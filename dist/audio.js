const maximumBuckets = 240_000;
const bucketsPerSecond = 200;
const wavReadSize = 2 * 1024 * 1024;
const mp3ReadSize = 128 * 1024;
const storeName = 'review';
let databasePromise;

function openStorage() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open('transcription-review', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          databasePromise = undefined;
        };
        resolve(database);
      };
    }).catch(error => {
      databasePromise = undefined;
      throw error;
    });
  }
  return databasePromise;
}

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

export async function loadProject() {
  const database = await openStorage();
  const store = database.transaction(storeName).objectStore(storeName);
  const [project, audio, peaks] = await Promise.all([
    requestValue(store.get('project')),
    requestValue(store.get('audio')),
    requestValue(store.get('peaks')),
  ]);
  return {project, audio, peaks};
}

async function writeStorage(write) {
  const database = await openStorage();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('The local save was interrupted.'));
    try {
      write(transaction.objectStore(storeName));
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export function saveProject(project) {
  return writeStorage(store => store.put(project, 'project'));
}

function writeAudio(store, blob, peaks) {
  if (blob) store.put(blob, 'audio');
  else store.delete('audio');
  if (peaks) store.put(peaks, 'peaks');
  else store.delete('peaks');
}

export function saveAudio(blob, peaks = null) {
  return writeStorage(store => writeAudio(store, blob, peaks));
}

export function saveProjectWithAudio(project, blob, peaks = null) {
  return writeStorage(store => {
    store.put(project, 'project');
    writeAudio(store, blob, peaks);
  });
}

export function savePeaks(peaks) {
  return writeStorage(store => store.put(peaks, 'peaks'));
}

function checkAbort(signal) {
  signal?.throwIfAborted();
}

function yieldToBrowser() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function readView(blob, offset, bytes) {
  return new DataView(await blob.slice(offset, offset + bytes).arrayBuffer());
}

function chunkType(view, offset = 0) {
  return String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset, 4));
}

function peakArrays(count) {
  const min = new Float32Array(count).fill(1);
  const max = new Float32Array(count).fill(-1);
  return {min, max};
}

function makePeaks(frameCount, sampleRate) {
  const duration = frameCount / sampleRate;
  const count = Math.max(1, Math.min(frameCount, maximumBuckets, Math.ceil(duration * bucketsPerSecond)));
  return {...peakArrays(count), duration};
}

function finishPeaks(min, max, duration) {
  for (let index = 0; index < min.length; index++) {
    if (min[index] > max[index]) {
      min[index] = 0;
      max[index] = 0;
    } else {
      min[index] = Math.max(-1, min[index]);
      max[index] = Math.min(1, max[index]);
    }
  }
  return {min, max, duration};
}

function wavSampleReader(code, bits, littleEndian) {
  if (code === 3) {
    if (bits === 32) return (view, offset) => view.getFloat32(offset, littleEndian);
    if (bits === 64) return (view, offset) => view.getFloat64(offset, littleEndian);
  }
  if (code !== 1) return null;
  switch (bits) {
    case 8:
      return (view, offset) => (view.getUint8(offset) - 128) / 128;
    case 16:
      return (view, offset) => view.getInt16(offset, littleEndian) / 32768;
    case 24:
      return (view, offset) => littleEndian
        ? (view.getInt8(offset + 2) * 65536 + view.getUint16(offset, true)) / 8388608
        : (view.getInt8(offset) * 65536 + view.getUint16(offset + 1, false)) / 8388608;
    case 32:
      return (view, offset) => view.getInt32(offset, littleEndian) / 2147483648;
    default:
      return null;
  }
}

async function wavInformation(blob, header, signal) {
  if (header.byteLength < 12 || chunkType(header, 8) !== 'WAVE') return null;
  const type = chunkType(header);
  if (!['RIFF', 'RIFX', 'RF64', 'BW64'].includes(type)) return null;
  const littleEndian = type !== 'RIFX';
  let data;
  let format;
  let longDataLength;
  let offset = 12;

  while ((!format || !data) && offset + 8 <= blob.size) {
    checkAbort(signal);
    const chunk = await readView(blob, offset, 8);
    const name = chunkType(chunk);
    let size = chunk.getUint32(4, littleEndian);
    const content = offset + 8;

    if (name === 'ds64' && size >= 28 && content + 28 <= blob.size) {
      const sizes = await readView(blob, content, 28);
      longDataLength = sizes.getUint32(8, true) + sizes.getUint32(12, true) * 2 ** 32;
    }
    if (name === 'fmt ' && size >= 16 && content + 16 <= blob.size) {
      const description = await readView(blob, content, Math.min(size, 40));
      let code = description.getUint16(0, littleEndian);
      const channels = description.getUint16(2, littleEndian);
      const sampleRate = description.getUint32(4, littleEndian);
      const frameSize = description.getUint16(12, littleEndian);
      const bits = description.getUint16(14, littleEndian);
      if (code === 65534 && description.byteLength >= 40) code = description.getUint16(24, littleEndian);
      const readSample = wavSampleReader(code, bits, littleEndian);
      if (!readSample || !channels || !sampleRate || frameSize < channels * bits / 8) return null;
      format = {channels, sampleRate, frameSize, sampleSize: bits / 8, readSample};
    }
    if (name === 'data') {
      if (size === 0xffffffff && Number.isSafeInteger(longDataLength)) size = longDataLength;
      data = {start: content, bytes: Math.min(size, blob.size - content)};
    }
    offset = content + size + size % 2;
  }

  return format && data ? {...format, ...data} : null;
}

async function wavPeaks(blob, wav, signal, onProgress) {
  const {start, bytes, channels, sampleRate, frameSize, sampleSize, readSample} = wav;
  const frameCount = Math.floor(bytes / frameSize);
  if (!frameCount) throw new Error('The audio does not contain any samples.');
  const {min, max, duration} = makePeaks(frameCount, sampleRate);
  const framesPerRead = Math.max(1, Math.floor(wavReadSize / frameSize));
  const bucketRatio = min.length / frameCount;

  for (let frame = 0; frame < frameCount; frame += framesPerRead) {
    checkAbort(signal);
    const frames = Math.min(framesPerRead, frameCount - frame);
    const samples = await readView(blob, start + frame * frameSize, frames * frameSize);
    checkAbort(signal);
    for (let index = 0; index < frames; index++) {
      const bucket = Math.floor((frame + index) * bucketRatio);
      let low = min[bucket];
      let high = max[bucket];
      for (let channel = 0; channel < channels; channel++) {
        const sample = readSample(samples, index * frameSize + channel * sampleSize);
        if (sample < low) low = sample;
        if (sample > high) high = sample;
      }
      min[bucket] = low;
      max[bucket] = high;
    }
    onProgress((frame + frames) / frameCount);
  }
  checkAbort(signal);
  return finishPeaks(min, max, duration);
}

const mpeg1Bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const mpeg2Bitrates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const mpegSampleRates = [44100, 48000, 32000];

function mp3Frame(bytes, offset) {
  if (offset + 4 > bytes.length || bytes[offset] !== 0xff) return null;
  const flags = bytes[offset + 1];
  if ((flags & 0xe0) !== 0xe0 || (flags & 0x06) !== 2) return null;
  const bitrateFlags = bytes[offset + 2];
  const mode = bytes[offset + 3];
  const version = (flags >> 3) & 3;
  if (version === 1) return null;
  const mpeg1 = version === 3;
  const bitrate = (mpeg1 ? mpeg1Bitrates : mpeg2Bitrates)[bitrateFlags >> 4];
  const sampleRate = mpegSampleRates[(bitrateFlags >> 2) & 3] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  if (!bitrate || !sampleRate) return null;
  const padding = (bitrateFlags >> 1) & 1;
  const samples = mpeg1 ? 1152 : 576;
  const length = Math.floor((samples / 8) * bitrate * 1000 / sampleRate) + padding;
  return {sampleRate, samples, length, channels: (mode >> 6) === 3 ? 1 : 2};
}

async function mp3Start(blob, header) {
  let start = 0;
  if (header.byteLength >= 10 && header.getUint8(0) === 73 && header.getUint8(1) === 68 && header.getUint8(2) === 51) {
    const size = header.getUint8(6) * 2 ** 21 + header.getUint8(7) * 2 ** 14
      + header.getUint8(8) * 2 ** 7 + header.getUint8(9);
    start = 10 + size + ((header.getUint8(5) & 16) ? 10 : 0);
  } else if (!/mpeg|mp3/i.test(`${blob.type} ${blob.name ?? ''}`)
    && !mp3Frame(new Uint8Array(header.buffer), 0)) {
    return null;
  }

  const bytes = new Uint8Array(await blob.slice(start, start + mp3ReadSize).arrayBuffer());
  for (let index = 0; index + 4 <= bytes.length; index++) {
    const frame = mp3Frame(bytes, index);
    if (!frame || index + frame.length > bytes.length) continue;
    const next = mp3Frame(bytes, index + frame.length);
    if (next?.sampleRate === frame.sampleRate || index + frame.length === bytes.length) {
      return {offset: start + index, frame};
    }
  }
  return null;
}

function streamingAccumulator(sampleRate) {
  const {min, max} = peakArrays(maximumBuckets);
  let framesPerBucket = Math.max(1, Math.ceil(sampleRate / bucketsPerSecond));
  let frameTotal = 0;
  let plane = new Float32Array();

  return {
    add(data) {
      const frames = data.numberOfFrames;
      while (frameTotal + frames > framesPerBucket * maximumBuckets) {
        const half = maximumBuckets / 2;
        for (let index = 0; index < half; index++) {
          min[index] = Math.min(min[index * 2], min[index * 2 + 1]);
          max[index] = Math.max(max[index * 2], max[index * 2 + 1]);
        }
        min.fill(1, half);
        max.fill(-1, half);
        framesPerBucket *= 2;
      }
      if (plane.length < frames) plane = new Float32Array(frames);
      for (let channel = 0; channel < data.numberOfChannels; channel++) {
        data.copyTo(plane, {planeIndex: channel, format: 'f32-planar'});
        for (let index = 0; index < frames; index++) {
          const bucket = Math.floor((frameTotal + index) / framesPerBucket);
          const sample = plane[index];
          if (sample < min[bucket]) min[bucket] = sample;
          if (sample > max[bucket]) max[bucket] = sample;
        }
      }
      frameTotal += frames;
    },
    result() {
      if (!frameTotal) throw new Error('The audio does not contain any samples.');
      const count = Math.ceil(frameTotal / framesPerBucket);
      return finishPeaks(min.slice(0, count), max.slice(0, count), frameTotal / sampleRate);
    },
  };
}

async function mp3Peaks(blob, start, signal, onProgress) {
  const {sampleRate, channels} = start.frame;
  const config = {codec: 'mp3', sampleRate, numberOfChannels: channels};
  const {supported} = await AudioDecoder.isConfigSupported(config);
  if (!supported) return null;
  let failure;
  let peaks;
  const decoder = new AudioDecoder({
    output(data) {
      try {
        if (!signal?.aborted && !failure) {
          peaks ??= streamingAccumulator(data.sampleRate);
          peaks.add(data);
        }
      } catch (error) {
        failure = error;
      } finally {
        data.close();
      }
    },
    error(error) { failure = error; },
  });
  decoder.configure(config);

  let offset = start.offset;
  let samples = 0;
  try {
    while (offset + 4 <= blob.size) {
      checkAbort(signal);
      if (failure) throw failure;
      const bytes = new Uint8Array(await blob.slice(offset, offset + mp3ReadSize).arrayBuffer());
      const finalRead = offset + bytes.length === blob.size;
      let cursor = 0;
      while (cursor + 4 <= bytes.length) {
        const frame = mp3Frame(bytes, cursor);
        if (!frame || frame.sampleRate !== sampleRate) {
          cursor++;
          continue;
        }
        if (cursor + frame.length > bytes.length) {
          if (finalRead) cursor++;
          else break;
          continue;
        }
        while (decoder.decodeQueueSize >= 128) {
          checkAbort(signal);
          if (failure) throw failure;
          await yieldToBrowser();
        }
        decoder.decode(new EncodedAudioChunk({
          type: 'key',
          timestamp: Math.round(samples * 1e6 / sampleRate),
          data: bytes.subarray(cursor, cursor + frame.length),
        }));
        cursor += frame.length;
        samples += frame.samples;
      }
      offset += cursor;
      onProgress(Math.min(0.99, offset / blob.size));
      if (finalRead) break;
    }
    await decoder.flush();
    if (failure) throw failure;
    checkAbort(signal);
    return peaks?.result() ?? null;
  } finally {
    if (decoder.state !== 'closed') decoder.close();
  }
}

async function browserPeaks(blob, signal, onProgress) {
  const OfflineContext = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error('Waveform decoding is unavailable in this browser.');
  const onDecodeProgress = 0.65;
  const context = new OfflineContext(1, 1, 8000);
  const bytes = await blob.arrayBuffer();
  checkAbort(signal);
  onProgress(0.08);
  const decoded = await context.decodeAudioData(bytes);
  checkAbort(signal);

  const {min, max, duration} = makePeaks(decoded.length, decoded.sampleRate);
  const step = 262_144;
  const bucketRatio = min.length / decoded.length;
  const channels = Array.from({length: decoded.numberOfChannels}, (_, index) => decoded.getChannelData(index));
  for (let frame = 0; frame < decoded.length; frame += step) {
    checkAbort(signal);
    const end = Math.min(decoded.length, frame + step);
    for (const samples of channels) {
      for (let index = frame; index < end; index++) {
        const bucket = Math.floor(index * bucketRatio);
        const sample = samples[index];
        if (sample < min[bucket]) min[bucket] = sample;
        if (sample > max[bucket]) max[bucket] = sample;
      }
    }
    onProgress(onDecodeProgress + (1 - onDecodeProgress) * end / decoded.length);
    if (end < decoded.length) await yieldToBrowser();
  }
  checkAbort(signal);
  return finishPeaks(min, max, duration);
}

export async function extractPeaks(blob, {signal, onProgress = () => {}} = {}) {
  checkAbort(signal);
  if (!blob?.size) throw new Error('Choose an audio file to generate a waveform.');
  const header = await readView(blob, 0, 12);
  const wav = await wavInformation(blob, header, signal);
  if (wav) return wavPeaks(blob, wav, signal, onProgress);

  if (typeof AudioDecoder !== 'undefined' && typeof EncodedAudioChunk !== 'undefined') {
    try {
      const start = await mp3Start(blob, header);
      const peaks = start && await mp3Peaks(blob, start, signal, onProgress);
      if (peaks) {
        onProgress(1);
        return peaks;
      }
    } catch {
      checkAbort(signal);
      // Browsers may support playback for a file whose WebCodecs decoder rejected it.
    }
  }

  return browserPeaks(blob, signal, onProgress);
}
