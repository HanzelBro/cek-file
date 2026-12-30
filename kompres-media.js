// Mengecilkan video dan audio memakai encoder bawaan perangkat, lewat pustaka Mediabunny.

import { FileError, formatSize } from './common.js';
import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, OggOutputFormat, Output, Quality, WebMOutputFormat,
  canEncodeAudio, getFirstEncodableVideoCodec,
} from './pustaka/mediabunny.min.js';

// Tanpa ini pustakanya membuat worker dari blob, yang dilarang oleh aturan keamanan halaman.
globalThis[Symbol.for('mediabunny:workerUrl')] = new URL('pustaka/mediabunny.worker.js', import.meta.url).href;

const AUDIO_RATES = [192_000, 160_000, 128_000, 96_000, 64_000, 48_000, 32_000];
const LOWEST_BITS = 0.02; // bit per piksel. Di bawah ini gambarnya pecah
const SCALED_BITS = 0.035;
const SHORTEST_SIDE = 144;

/** Laju data video. `needsScale` berarti dimensinya harus turun dulu, `possible` salah berarti tetap tidak akan muat. */
export function planVideo({ width, height, fps, duration, videoRate, audioRate }, choice) {
  const frames = Math.min(fps, 30) * (fps > 31 ? 1.3 : 1);
  const pixels = width * height * frames;
  if (choice.quality) {
    const bits = 0.035 + (choice.quality - 0.5) / 7;
    return { bitrate: Math.min(pixels * bits, videoRate * choice.quality), scale: 1, needsScale: false, possible: true };
  }
  const bitrate = choice.limit * 8 * 0.95 / duration - audioRate;
  const shortest = SHORTEST_SIDE / Math.min(width, height);
  const smallest = Math.ceil((pixels * Math.min(1, shortest) ** 2 * SCALED_BITS + audioRate) * duration / 8 / 0.95);
  if (bitrate >= pixels * LOWEST_BITS) return { bitrate: Math.min(bitrate, videoRate), scale: 1, needsScale: false, possible: true, smallest };
  const scale = Math.sqrt(Math.max(0, bitrate) / (pixels * SCALED_BITS));
  return { bitrate, scale, needsScale: true, possible: scale >= shortest, smallest };
}

/** Hasil: `{ blob, extension, fits, notes }`, atau `{ fits: false, scaled }` yang menunggu persetujuan pengguna. */
export async function compressMedia(file, choice, { onProgress = () => {}, signal } = {}) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!await input.canRead()) throw unsupported();
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    if ((!video && !audio) || !(duration > 0)) throw unsupported();
    const job = { file, choice, input, video, audio, duration, onProgress, signal };
    return await (video ? compressVideo(job) : compressAudio(job));
  } catch (error) {
    if (signal?.aborted) throw new FileError('Dibatalkan. File aslimu tidak berubah.');
    if (error instanceof FileError) throw error;
    console.error(error);
    throw new FileError('Video atau audio ini gagal diolah di browser ini. Coba dengan Chrome atau Edge di laptop.');
  } finally {
    input.dispose();
  }
}

const unsupported = () => new FileError('Video atau audio ini rusak, atau jenisnya belum didukung browser ini.');

async function compressVideo(job) {
  const { file, choice, video, audio, duration, input } = job;
  const width = await video.getDisplayWidth();
  const height = await video.getDisplayHeight();
  const fps = (await video.computePacketStats(200)).averagePacketRate || 30;
  const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], { width, height });
  if (!codec) throw new FileError('Browser ini belum bisa mengecilkan video. Coba dengan Chrome atau Edge.');
  const mp4 = codec === 'avc';

  const sound = audio ? await planSound(job, mp4) : { rate: 0, options: {} };
  const videoRate = Math.max(1, file.size * 8 / duration - sound.source);
  const plan = planVideo({ width, height, fps, duration, videoRate: audio ? videoRate : file.size * 8 / duration, audioRate: sound.rate }, choice);
  if (!plan.possible) throw new FileError(`Batas ${choice.label} terlalu kecil untuk video ini. Paling kecil sekitar ${formatSize(plan.smallest)}.`);

  const even = (value) => Math.max(2, Math.round(value * plan.scale / 2) * 2);
  const size = plan.needsScale ? { width: even(width), height: even(height) } : null;
  if (size && !choice.scaleAllowed) return { fits: false, scaled: { from: { width, height }, to: size } };

  const notes = [`Disimpan sebagai ${mp4 ? 'MP4' : 'WebM'}. Data lokasi dan kamera dihapus.`];
  if ((await input.getAudioTracks()).length > 1) notes.push('Hanya suara utama yang ikut.');
  if (size) notes.unshift(`Dimensi menjadi ${size.width} × ${size.height}.`);

  // Encoder bawaan perangkat bisa meleset dari target, jadi hasilnya diukur dan diulang kalau perlu.
  let { bitrate } = plan;
  for (let attempt = 1; ; attempt++) {
    const blob = await convert(job, mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(), {
      video: { codec, quality: new Quality({ bitrate: Math.round(bitrate) }), forceTranscode: true, ...(size && { ...size, fit: 'fill' }) },
      audio: sound.options,
      tags: {},
    });
    const fits = !choice.limit || blob.size <= choice.limit;
    if (fits || attempt === 3) return { blob, extension: mp4 ? 'mp4' : 'webm', fits, notes };
    const audioSize = sound.rate * duration / 8;
    bitrate *= Math.min(0.9, Math.max(0.2, (choice.limit - audioSize) / (blob.size - audioSize)) * 0.95);
  }
}

/** Suara di dalam video. AAC didahulukan karena bisa diputar di semua HP. */
async function planSound({ audio, choice, duration }, mp4) {
  const source = await audioRate(audio);
  const wanted = choice.quality ? soundRate(choice.quality) : Math.min(128_000, choice.limit * 8 / duration * 0.2);
  const format = await audioFormat(audio);
  const codec = await audio.getCodec();
  if (mp4 && codec === 'aac' && source <= Math.max(wanted, 64_000) * 1.1) return { source, rate: source, options: {} };
  if (mp4) {
    const rate = await pickAac(wanted, format) ?? await pickAac(Infinity, format, true);
    if (rate) return { source, rate, options: { codec: 'aac', quality: new Quality({ bitrate: rate }), forceTranscode: true } };
  }
  const rate = Math.max(32_000, Math.round(wanted));
  return { source, rate, options: { codec: 'opus', quality: new Quality({ bitrate: rate }), forceTranscode: true } };
}

async function compressAudio(job) {
  const { audio, choice, duration } = job;
  const wanted = choice.quality ? soundRate(choice.quality) : choice.limit * 8 * 0.95 / duration;
  if (wanted < 12_000) {
    throw new FileError(`Batas ${choice.label} terlalu kecil untuk audio ini. Paling kecil sekitar ${formatSize(12_000 * duration / 8 / 0.95)}.`);
  }
  const aac = await pickAac(wanted, await audioFormat(audio));
  if (!aac && !await canEncodeAudio('opus')) throw new FileError('Browser ini belum bisa mengecilkan audio. Coba dengan Chrome atau Edge.');
  const rate = aac ?? Math.round(Math.min(wanted, 128_000));
  const blob = await convert(job, aac ? new Mp4OutputFormat() : new OggOutputFormat(), {
    audio: { codec: aac ? 'aac' : 'opus', quality: new Quality({ bitrate: rate }), forceTranscode: true },
    tags: ({ title, artist, album, trackNumber }) => ({ title, artist, album, trackNumber }),
  });
  return {
    blob, extension: aac ? 'm4a' : 'ogg', fits: !choice.limit || blob.size <= choice.limit,
    notes: [`Disimpan sebagai ${aac ? 'M4A' : 'OGG'}. Judul dan nama artis, kalau ada, tetap ikut.`],
  };
}

const soundRate = (quality) => (quality > 0.8 ? 128_000 : quality > 0.6 ? 96_000 : 64_000);
const audioRate = async (track) => (await track.computePacketStats(500)).averageBitrate;
const audioFormat = async (track) => ({ numberOfChannels: await track.getNumberOfChannels(), sampleRate: await track.getSampleRate() });

/** Laju AAC tertinggi yang didukung dan tidak melebihi `wanted`, atau yang terendah kalau `lowest`. */
async function pickAac(wanted, format, lowest = false) {
  const rates = AUDIO_RATES.filter((rate) => rate <= wanted);
  for (const rate of lowest ? rates.reverse() : rates) {
    if (await canEncodeAudio('aac', { ...format, quality: new Quality({ bitrate: rate }) })) return rate;
  }
  return null;
}

async function convert({ input, onProgress, signal }, format, options) {
  signal?.throwIfAborted();
  const target = new BufferTarget();
  const conversion = await Conversion.init({ input, output: new Output({ format, target }), tracks: 'primary', showWarnings: false, ...options });
  // Lebih baik gagal daripada diam-diam kehilangan gambar atau suara.
  if (!conversion.isValid || conversion.discardedTracks.length) throw unsupported();
  conversion.onProgress = onProgress;
  const cancel = () => conversion.cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    await conversion.execute();
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  return new Blob([target.buffer], { type: format.mimeType });
}
