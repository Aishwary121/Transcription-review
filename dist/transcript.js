const timestamp = String.raw`(?:\d+:){0,2}\d+(?:[.,]\d+)?`;
const rangeSeparator = String.raw`(?:-->|->|→|[–—-]|\bto\b)`;
const range = `${timestamp}\\s*${rangeSeparator}\\s*${timestamp}`;
const enclosedTiming = new RegExp(`^([\\[(])\\s*(${range}|${timestamp})\\s*([\\])])`, 'i');
const bareRange = new RegExp(`^(${range})(?=$|[\\s:|,])`, 'i');
const bareStart = new RegExp(`^(${timestamp})(?=$|[\\s:|,])`);
const splitRange = new RegExp(`\\s*${rangeSeparator}\\s*`, 'i');
const namedSpeaker = /^(?:speaker|spk|sp|channel|ch|वक्ता)[\s_.#-]*[\p{L}\d]+$/iu;
const annotation = /^(?:laugh(?:ter)?|cry|cough|throat_clear|sneeze|hiccup|burp|gasp|heavy_breathing|gag|melodic_vocalization|yell|cheer|boo|other_vocalization|noise|music|silence|inaudible|bg (?:noise|speech)|foreign language|overlap|pause|crosstalk|unintelligible|unclear|background_noise|applause)$/i;

export function parseTime(input) {
  const value = String(input ?? '').trim();
  if (!/^(?:\d+:){0,2}\d+(?:[.,]\d+)?$/.test(value)) return NaN;

  const parts = value.replace(',', '.').split(':').map(Number);
  if (parts.length > 1 && parts.at(-1) >= 60) return NaN;
  if (parts.length === 3 && parts[1] >= 60) return NaN;

  const seconds = parts.reduce((total, part) => total * 60 + part, 0);
  return Number.isFinite(seconds) ? seconds : NaN;
}

export function formatTime(seconds, decimals = 2) {
  const precision = Number.isFinite(decimals) ? Math.min(6, Math.max(0, Math.trunc(decimals))) : 2;
  const scale = 10 ** precision;
  const units = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * scale);
  const elapsedSeconds = Math.floor(units / scale);
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor(elapsedSeconds / 60) % 60;
  const wholeSeconds = elapsedSeconds % 60;
  const clock = `${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}`;
  const fraction = precision ? `.${String(units % scale).padStart(precision, '0')}` : '';
  return `${hours ? `${String(hours).padStart(2, '0')}:` : ''}${clock}${fraction}`;
}

function asSpeaker(value) {
  const label = value.trim();
  return label.length <= 80 && /^[\p{L}\p{N}][\p{L}\p{N}\p{M} .'’_#@/+()-]*$/u.test(label) ? label : '';
}

function escapedField(value) {
  return value.replaceAll('\\', '\\\\').replaceAll(']', '\\]').replaceAll('\n', '\\n').replaceAll('\r', '\\r');
}

function unescapeField(value) {
  return value.replace(/\\([\\\]nr])/g, (_, char) => ({ n: '\n', r: '\r' })[char] ?? char);
}

function readSpeaker(line, allowAnyColonLabel = true) {
  const voice = line.match(/^<v(?:\.[^ >]+)*\s+([^>]+)>(.*)$/i);
  if (voice) return { speaker: voice[1].trim(), text: voice[2].replace(/<\/v>\s*$/i, '') };

  const marked = line.match(/^\[speaker:\s*((?:\\.|[^\\\]])*)\]\s*:?[ \t]*(.*)$/i);
  if (marked) return { speaker: unescapeField(marked[1]), text: marked[2] };

  const bracketed = line.match(/^\[([^\]]+)\]\s*:?[ \t]*(.*)$/);
  const colon = line.match(/^([^:\n]{1,80})[:：][ \t]*(.*)$/u);
  const shortLabel = line.match(/^([^\s:]+(?:[ _-]+\d+)?)\s+(.*)$/u);

  for (const match of [bracketed, colon, shortLabel]) {
    if (!match) continue;
    const speaker = asSpeaker(match[1]);
    const canUseColon = match === colon && allowAnyColonLabel;
    const canUseBracket = match === bracketed && !annotation.test(speaker);
    if (speaker && (canUseColon || canUseBracket || namedSpeaker.test(speaker))) {
      return { speaker, text: match[2] };
    }
  }

  return { speaker: '', text: line };
}

function readTiming(line) {
  const enclosed = line.match(enclosedTiming);
  let match = enclosed && (enclosed[1] === '[' ? enclosed[3] === ']' : enclosed[3] === ')') ? enclosed : null;
  let value = match?.[2];

  if (!match) {
    match = line.match(bareRange);
    value = match?.[1];
  }

  if (!match) {
    match = line.match(bareStart);
    value = match?.[1];
    if (!value || !/[:.,]/.test(value)) return null;
  }

  const [rawStart, rawEnd] = value.split(splitRange);
  const start = parseTime(rawStart);
  if (!Number.isFinite(start)) return null;

  const end = rawEnd === undefined ? null : parseTime(rawEnd);
  const text = line.slice(match[0].length).replace(/^[\s:|,]+/, '');
  const hasSettings = rawEnd !== undefined && /^(?:(?:vertical|line|position|size|align|region):\S+\s*)+$/i.test(text);
  return { start, end, text: hasSettings ? '' : text };
}

function readCue(line) {
  const timeFirst = readTiming(line);
  if (timeFirst) return { ...timeFirst, ...readSpeaker(timeFirst.text) };

  const explicitSpeaker = readSpeaker(line);
  if (explicitSpeaker.speaker) {
    const timing = readTiming(explicitSpeaker.text);
    if (timing) return { ...timing, speaker: explicitSpeaker.speaker };
  }

  const speakerFirst = line.match(/^(.{1,80}?)\s+(?=[\[(]\s*\d|\d+:\d)(.*)$/u);
  if (!speakerFirst) return null;

  const speaker = asSpeaker(speakerFirst[1].replace(/[:|,-]+$/, ''));
  const timing = speaker && readTiming(speakerFirst[2]);
  return timing ? { ...timing, speaker } : null;
}

export function parseTranscript(input) {
  const lines = String(input ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const isVtt = /^WEBVTT(?:[ \t]|$)/i.test(lines[0]);
  const cues = [];
  const labels = new Set();
  let current = null;
  let inHeader = isVtt;
  let skipBlock = false;
  let newParagraph = false;

  for (let index = isVtt ? 1 : 0; index < lines.length; index++) {
    const rawLine = lines[index];
    if (current?.start != null && rawLine.startsWith('  ')) {
      current.text += `\n${rawLine.slice(2)}`;
      newParagraph = false;
      continue;
    }

    const line = rawLine.trim();
    if (!line) {
      inHeader = false;
      skipBlock = false;
      newParagraph = true;
      continue;
    }
    if (isVtt && /^(?:NOTE(?:\s|$)|STYLE$|REGION$)/.test(line)) skipBlock = true;
    if (skipBlock) continue;

    const cue = readCue(line);
    if (cue) {
      current = cue;
      cues.push(current);
      if (cue.speaker) labels.add(cue.speaker);
      inHeader = false;
      newParagraph = false;
      continue;
    }

    const possibleCueId = /^\d+$/.test(line) || (isVtt && (!current || newParagraph));
    const next = possibleCueId ? readTiming(lines[index + 1]?.trim() ?? '') : null;
    if (next?.end !== null && next?.end !== undefined) continue;
    if (inHeader) continue;

    const firstText = current?.start !== null && current?.start !== undefined && !current.text;
    const label = readSpeaker(line, !current || current.start === null || firstText || newParagraph);
    if (firstText) {
      current.speaker ||= label.speaker;
      current.text = current.speaker === label.speaker ? label.text : line;
      if (current.speaker) labels.add(current.speaker);
    } else if (!current || current.start === null || (label.speaker && (newParagraph || labels.has(label.speaker)))) {
      current = { start: null, end: null, ...label };
      cues.push(current);
      if (current.speaker) labels.add(current.speaker);
    } else {
      current.text += `${newParagraph ? '\n\n' : '\n'}${line}`;
    }
    newParagraph = false;
  }

  let missingStarts = 0;
  let missingEnds = 0;
  let invalidEnds = 0;
  let inferredStart = 0;
  const segments = cues.map((cue, index) => {
    const start = cue.start ?? inferredStart;
    if (cue.start === null) missingStarts++;

    let end = cue.end;
    if (end === null || !Number.isFinite(end) || end <= start) {
      const nextStart = cues[index + 1]?.start;
      end = Number.isFinite(nextStart) && nextStart > start ? nextStart : start + 5;
      if (cue.end === null && cue.start !== null) missingEnds++;
      if (cue.end !== null) invalidEnds++;
    }
    inferredStart = end;

    return {
      id: `segment-${index + 1}`,
      start,
      end,
      speaker: cue.speaker || 'Speaker 1',
      text: cue.text.trimEnd(),
      tags: [],
    };
  });

  const warnings = [];
  if (missingStarts) warnings.push(`Added estimated times to ${missingStarts} ${missingStarts === 1 ? 'segment' : 'segments'} without timestamps. Check them against the audio.`);
  if (missingEnds) warnings.push(`Estimated missing end times for ${missingEnds} ${missingEnds === 1 ? 'segment' : 'segments'}.`);
  if (invalidEnds) warnings.push(`Adjusted ${invalidEnds} ${invalidEnds === 1 ? 'end time that was' : 'end times that were'} invalid or earlier than the start.`);
  return { segments, speakers: [...new Set(segments.map(({ speaker }) => speaker))], warnings };
}

function formatExportTime(seconds) {
  const time = formatTime(seconds, 3);
  return time.split(':').length === 2 ? `00:${time}` : time;
}

export function serializeTranscript(segments) {
  return segments.map(({ start, end, speaker, text, tags = [] }) => {
    const label = asSpeaker(speaker) === speaker ? `${speaker}:` : `[speaker: ${escapedField(speaker)}]`;
    const timing = `[${formatExportTime(start)} - ${formatExportTime(end)}]`;
    const annotations = tags.map((tag) => annotation.test(tag) ? `[${tag}]` : `[tag: ${escapedField(tag)}]`);
    const body = text.replaceAll('\n', '\n  ');
    return [timing, label, body, ...annotations].filter(Boolean).join(' ');
  }).join('\n') + (segments.length ? '\n' : '');
}
