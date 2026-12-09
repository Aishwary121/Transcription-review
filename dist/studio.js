import { extractPeaks, loadProject, saveProject, saveProjectWithAudio, savePeaks } from './audio.js';
import { parseTranscript, formatTime, parseTime, serializeTranscript } from './transcript.js';
import { getTimelineGap, Waveform } from './waveform.js';

const $ = (id) => document.getElementById(id);
const audio = $('audio');
const timeline = $('timeline');
const segmentList = $('segments');
const popup = $('popup');
const demoAudio = new URL('./demo.wav', import.meta.url).href;
const pageSize = 80;
const defaultZoom = 5;
const transcriptTags = ['[inaudible]', '[BG NOISE]', '[foreign language]', '(laughing)', '(coughing)'];
const palette = [
  ['#347d66', '#def0e5', '#245943'], ['#8061ae', '#eee6fa', '#613e96'],
  ['#ae742f', '#f8ecd8', '#804d16'], ['#407caa', '#e1eef8', '#285e87'],
  ['#b75674', '#fae5ed', '#9a3255'], ['#417d82', '#ddf1f1', '#2e6266'],
  ['#9b6a4e', '#f4e8e1', '#72452e'], ['#69754c', '#eef1dd', '#4d5a2c'],
];
const icons = {
  wave: '<path d="M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4"/>',
  headphones: '<path d="M3 14v-2a9 9 0 0 1 18 0v2M3 14a2 2 0 0 1 2-2h2v7H5a2 2 0 0 1-2-2zm18 0a2 2 0 0 0-2-2h-2v7h2a2 2 0 0 0 2-2z"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  pencil: '<path d="m15 5 4 4m-13 5L16 4a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L10 18l-5 1z"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 19v-1a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v1m1-14a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v1"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 13h.1M10 13h.1M14 13h.1M18 13h.1M9 16h6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  import: '<path d="M8 6V4a1 1 0 0 1 1-1h7l4 4v13a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-2M16 3v5h4M3 12h11m-4-4 4 4-4 4"/>',
  export: '<path d="M12 15V3m-4 4 4-4 4 4M7 8H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-1"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5 5-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  maximize: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  back: '<path d="M5 8a8 8 0 1 1-1 7M4 4v5h5m5 1h-4v3h2a1.5 1.5 0 0 1 0 3h-2"/>',
  forward: '<path d="M19 8a8 8 0 1 0 1 7m0-11v5h-5m-1 1h-4v3h2a1.5 1.5 0 0 1 0 3h-2"/>',
  play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke-width="1.3"/>',
  pause: '<path d="M9 5v14m6-14v14" stroke-width="3"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3zm13 1 5 5m0-5-5 5"/>',
  lines: '<path d="M5 6h14M5 12h14M5 18h9"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  mouse: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v3"/>',
  split: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/>',
  merge: '<path d="M4 6h4c5 0 4 6 9 6h4M4 18h4c5 0 4-6 9-6m0-4 4 4-4 4"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7"/>',
};

function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] ?? ''}</svg>`;
}

function paintIcon(node, name) { node.innerHTML = icon(name); }
for (const node of document.querySelectorAll('[data-icon]')) paintIcon(node, node.dataset.icon);

let project = {
  demo: false,
  title: '',
  audioName: '',
  transcriptName: '',
  segments: [],
  speakers: [],
};
let duration = 0;
let cursor = 0;
let mediaSource = '';
let mediaBlob;
let peakController;
let mediaProblem = false;
let storageProblem = false;
let queuedAudioWrite = Promise.resolve();
let saveVersion = 0;
let savedVersion = 0;
let saveTimer;
let selected = project.segments[0]?.id ?? null;
let visibleStart = 0;
let visibleLimit = pageSize;
let speakerFilter = '';
let query = '';
let zoom = defaultZoom;
let playUntil = null;
let playSegmentId = null;
let toastTimer;
let popupAnchor;
let editAction;
let undoStack = [];
let redoStack = [];
let sorted = [];
let overlappingIds = new Set();
let rowNodes = new Map();
let activeIds = new Set();
let selectedAudioFile;
let selectedTranscriptFile;

const waveform = new Waveform({
  canvas: timeline, scroll: $('timeline-scroll'), spacer: $('timeline-spacer'), audio,
  onSeek: (seconds) => seek(seconds),
  onSelect: (id, options) => selectSegment(id, { jump: true, revealRow: true, ...options }),
  onResize: (id, start, end) => updateTimes(id, start, end),
  onMove: (id, start, end) => {
    if (updateTimes(id, start, end)) selectSegment(id, { jump: true, revealRow: true });
  },
  onCreate: (start, end) => addSegment(start, end, { fromTimeline: true }),
  onZoom: (value, anchorX) => setZoom(value, anchorX),
});

const audioPanel = $('audio-panel');
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--audio-panel-height', `${audioPanel.offsetHeight}px`);
}).observe(audioPanel);

function paintSpeaker(node, name) {
  const index = Math.max(0, project.speakers.indexOf(name));
  const [, bg, ink] = palette[index % palette.length];
  node.style.setProperty('--speaker-bg', bg);
  node.style.setProperty('--speaker-ink', ink);
}

function sortedSegments() {
  return [...project.segments].sort((a, b) => a.start - b.start || a.end - b.end);
}

function segmentById(id) { return project.segments.find((segment) => segment.id === id); }
function projectEnd() { return sorted.reduce((end, segment) => Math.max(end, segment.end), 0); }
function timeText(seconds) { return formatTime(seconds, 3).replace(/\.000$/, '.00'); }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function newId() { return crypto.randomUUID?.() ?? `segment-${Date.now()}-${Math.random().toString(36).slice(2)}`; }

function showNotice(message) {
  $('notice-message').textContent = message;
  $('notice').hidden = !message;
}

function showToast(message, undo = false) {
  const node = $('toast');
  node.textContent = message;
  if (undo) {
    const button = document.createElement('button');
    button.textContent = 'Undo';
    button.onclick = () => restoreHistory(undoStack, redoStack);
    node.append(button);
  }
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, undo ? 6500 : 3700);
}

function paintSaveStatus(label, error = false) {
  const node = $('save-status');
  node.hidden = false;
  node.dataset.error = String(error);
  paintIcon(node.firstElementChild, error ? 'info' : 'check-circle');
  node.lastElementChild.textContent = label;
}

function queueSave() {
  saveVersion++;
  paintSaveStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 160);
}

async function flushSave() {
  clearTimeout(saveTimer);
  const version = saveVersion;
  if (version <= savedVersion) return;
  const snapshot = structuredClone(project);
  try {
    await queuedAudioWrite;
    if (version <= savedVersion) return;
    await saveProject(snapshot);
    savedVersion = Math.max(savedVersion, version);
    if (saveVersion === version) paintSaveStatus(storageProblem ? 'Transcript saved · audio needs reimport' : 'Saved locally', storageProblem);
  } catch {
    if (saveVersion === version) paintSaveStatus('Local save failed · export to keep edits', true);
  }
}

function remember() {
  redoStack = [];
  undoStack.push(structuredClone(project));
  const limit = project.segments.length > 5000 ? 8 : 30;
  if (undoStack.length > limit) undoStack.shift();
}

function restoreHistory(source, destination) {
  if (!source.length) return;
  destination.push(structuredClone(project));
  project = source.pop();
  if (!project.speakers.includes(speakerFilter)) speakerFilter = '';
  if (selected && !segmentById(selected)) selected = null;
  renderProject();
  queueSave();
  showToast(source === undoStack ? 'Change undone' : 'Change restored');
}

function mutate(action, { rebuild = true } = {}) {
  remember();
  action();
  if (rebuild) renderProject();
  queueSave();
}

function setZoom(value, anchorX) {
  zoom = Math.round(clamp(value, 1, 256) * 100) / 100;
  waveform.setZoom(zoom, anchorX);
  $('zoom-label').textContent = `${Math.round(zoom * 100)}%`;
  $('zoom-out').disabled = zoom <= 1;
  $('zoom-in').disabled = zoom >= 256;
  $('zoom-fit').disabled = zoom <= 1;
}

function renderProject() {
  sorted = sortedSegments();
  overlappingIds = new Set();
  let furthest;
  for (const segment of sorted) {
    if (furthest && segment.start < furthest.end) {
      overlappingIds.add(furthest.id);
      overlappingIds.add(segment.id);
    }
    if (!furthest || segment.end > furthest.end) furthest = segment;
  }
  $('overlap-notice').hidden = !overlappingIds.size;
  $('overlap-message').textContent = overlappingIds.size ? `${overlappingIds.size} segments overlap. Adjust their time ranges before exporting.` : '';
  const total = duration || projectEnd();
  $('audio-file-label').textContent = project.audioName || 'Add audio';
  $('audio-file-card').title = project.audioName || 'Import audio';
  $('audio-file-detail').textContent = duration ? `${formatTime(duration, 0)} · Audio` : project.audioName ? 'Audio file' : 'Choose an audio file';
  $('transcript-file-label').textContent = project.transcriptName || 'Add transcript';
  $('transcript-file-card').title = project.transcriptName || 'Import transcript';
  $('transcript-file-detail').textContent = project.transcriptName ? `${sorted.length} segments` : 'TXT, SRT or VTT';
  $('duration-time').textContent = formatTime(total);
  $('export').disabled = !sorted.length;
  const colors = new Map(project.speakers.map((name, index) => [name, palette[index % palette.length][0]]));
  waveform.setSegments(sorted, colors);
  waveform.setSelected(selected);
  renderSpeakers();
  renderRows();
  paintTransport();
}

function renderSpeakers() {
  const counts = new Map();
  for (const { speaker } of sorted) counts.set(speaker, (counts.get(speaker) ?? 0) + 1);
  $('speaker-count').textContent = project.speakers.length;
  $('all-speakers').hidden = !speakerFilter;
  $('speaker-list').replaceChildren(...project.speakers.map((name, index) => {
    const row = document.createElement('div');
    row.className = `speaker-item${name === speakerFilter ? ' is-filtered' : ''}`;
    paintSpeaker(row, name);
    const button = document.createElement('button');
    button.className = 'speaker-filter';
    button.setAttribute('aria-pressed', String(name === speakerFilter));
    button.title = `Filter segments by ${name}`;
    button.innerHTML = '<span class="speaker-avatar"></span><span class="speaker-name"></span><span class="speaker-total"></span>';
    const letters = [...name.trim()];
    button.children[0].textContent = /^speaker\s*\d+$/i.test(name) ? String(index + 1) : (letters[0]?.toLocaleUpperCase() ?? '');
    button.children[1].textContent = name;
    button.children[2].textContent = counts.get(name) ?? 0;
    button.onclick = () => setSpeakerFilter(name === speakerFilter ? '' : name);
    const edit = document.createElement('button');
    edit.className = 'icon-button small speaker-edit';
    edit.title = `Rename ${name}`;
    edit.setAttribute('aria-label', edit.title);
    paintIcon(edit, 'pencil');
    edit.onclick = () => editSpeaker(name);
    row.append(button, edit);
    return row;
  }));
}

function setSpeakerFilter(label) {
  speakerFilter = label;
  visibleStart = 0;
  visibleLimit = pageSize;
  renderSpeakers();
  renderRows();
  $('transcript-title').closest('section').scrollIntoView({ block: 'start' });
}

function matchingSegments() {
  return sorted.filter((segment) => (!speakerFilter || segment.speaker === speakerFilter) && (!query ||
    `${segment.speaker} ${segment.text} ${segment.tags.join(' ')}`.toLocaleLowerCase().includes(query)));
}

function renderRows() {
  const matching = matchingSegments();
  if (visibleStart >= matching.length) { visibleStart = 0; visibleLimit = pageSize; }
  $('transcript-count').textContent = speakerFilter ? `${speakerFilter} · ${matching.length} of ${sorted.length} segments` : `${sorted.length} ${sorted.length === 1 ? 'segment' : 'segments'}`;
  $('shown-count').textContent = visibleStart || matching.length > visibleLimit ? `Showing ${visibleStart + 1}–${Math.min(visibleLimit, matching.length)} of ${matching.length}` : query ? `${matching.length} matches` : '';
  $('load-earlier').hidden = visibleStart === 0;
  $('load-more').hidden = matching.length <= visibleLimit;
  const fragment = document.createDocumentFragment();
  rowNodes = new Map();
  const rowOrder = new Map(sorted.map((segment, index) => [segment.id, index + 1]));
  for (const segment of matching.slice(visibleStart, visibleLimit)) {
    const row = makeRow(segment, rowOrder.get(segment.id));
    rowNodes.set(segment.id, row);
    fragment.append(row);
  }
  if (!matching.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = sorted.length ? 'No segments match your search or speaker filter.' : 'Import a transcript or add a segment at the playhead.';
    fragment.append(empty);
  }
  segmentList.replaceChildren(fragment);
  scheduleTextFit();
  paintPlayingRows();
}

let textFitFrame;
function scheduleTextFit() {
  if (textFitFrame) return;
  textFitFrame = requestAnimationFrame(() => {
    textFitFrame = null;
    const fields = [...segmentList.querySelectorAll('textarea')];
    for (const field of fields) field.style.height = 'auto';
    const heights = fields.map((field) => Math.min(240, field.scrollHeight + 2));
    fields.forEach((field, index) => { field.style.height = `${heights[index]}px`; });
  });
}
let lastTranscriptWidth = 0;
new ResizeObserver(([entry]) => {
  if (entry.contentRect.width === lastTranscriptWidth) return;
  lastTranscriptWidth = entry.contentRect.width;
  scheduleTextFit();
}).observe(segmentList);

function makeRow(segment, number) {
  const row = document.createElement('article');
  row.className = `segment-row${selected === segment.id ? ' is-selected' : ''}`;
  row.dataset.id = segment.id;
  row.dataset.start = segment.start;
  row.dataset.end = segment.end;
  row.setAttribute('aria-label', `Segment ${number}`);
  row.innerHTML = `<div class="time-group"><button class="row-play" type="button" aria-label="Play segment ${number}" title="Play segment ${number}">${icon('play')}</button><input type="text" inputmode="text" aria-label="Segment ${number} start time"><span class="row-time-dash">–</span><input type="text" inputmode="text" aria-label="Segment ${number} end time"></div><label class="speaker-select"><select aria-label="Segment ${number} speaker"></select></label><div class="segment-content"><textarea rows="1" dir="auto" placeholder="Enter transcript text" aria-label="Segment ${number} transcript"></textarea><div class="tag-list"></div></div>
    <div class="row-actions">
      <button class="icon-button small row-delete" type="button" title="Delete segment" aria-label="Delete segment ${number}">${icon('trash')}</button>
      <button class="icon-button small row-split" type="button" title="Split at text cursor" aria-label="Split segment ${number} at the text cursor" aria-describedby="row-note-${number}">${icon('split')}</button>
      <button class="icon-button small row-merge" type="button" title="Merge with next segment" aria-label="Merge segment ${number} with the next segment">${icon('merge')}</button>
      <button class="icon-button small row-add" type="button" title="Add segment" aria-label="Add a segment after segment ${number}" aria-describedby="row-note-${number}">${icon('plus')}</button>
      <span class="row-add-note" id="row-note-${number}" role="status" hidden></span>
    </div>`;
  const play = row.querySelector('.row-play');
  play.disabled = !duration || mediaProblem || segment.start >= duration;
  play.onclick = () => playRow(segment.id);
  const [start, end] = row.querySelectorAll('.time-group input');
  start.value = timeText(segment.start);
  end.value = timeText(segment.end);
  for (const field of [start, end]) {
    const hasOverlap = overlappingIds.has(segment.id);
    field.title = hasOverlap ? 'This segment overlaps another time range' : 'Enter seconds or a timestamp such as 00:45.250';
    if (hasOverlap) field.setAttribute('aria-invalid', 'true');
    field.onkeydown = (event) => { if (event.key === 'Enter') field.blur(); };
    field.onchange = () => {
      const nextStart = field === start ? parseTime(start.value) : segment.start;
      const nextEnd = field === end ? parseTime(end.value) : segment.end;
      if (!updateTimes(segment.id, nextStart, nextEnd)) {
        start.value = timeText(segment.start);
        end.value = timeText(segment.end);
      }
    };
  }
  const speaker = row.querySelector('select');
  for (const label of project.speakers) speaker.append(new Option(label, label));
  speaker.value = segment.speaker;
  paintSpeaker(speaker.parentElement, segment.speaker);
  speaker.onchange = () => mutate(() => { segment.speaker = speaker.value; });
  const text = row.querySelector('textarea');
  text.value = segment.text;
  text.setSelectionRange(text.value.length, text.value.length);
  let recorded = false;
  text.onfocus = () => { recorded = false; };
  text.oninput = () => {
    if (!recorded) { remember(); recorded = true; }
    segment.text = text.value;
    text.style.height = 'auto';
    text.style.height = `${Math.min(240, text.scrollHeight + 2)}px`;
    queueSave();
  };
  const tags = row.querySelector('.tag-list');
  for (const value of segment.tags) {
    const chip = document.createElement('button');
    chip.className = 'tag-chip';
    chip.textContent = value;
    chip.insertAdjacentHTML('beforeend', icon('x'));
    chip.title = `Remove tag ${value}`;
    chip.onclick = () => mutate(() => { segment.tags = segment.tags.filter((tag) => tag !== value); });
    tags.append(chip);
  }
  const addTag = document.createElement('button');
  addTag.className = 'tag-add';
  addTag.title = 'Tag selected words or insert a tag at the cursor';
  addTag.innerHTML = `${icon('plus')} Tag`;
  addTag.onclick = () => openTags(addTag, segment);
  tags.append(addTag);
  if (duration && segment.end > duration + .01) {
    const warning = document.createElement('span');
    warning.className = 'segment-warning';
    warning.textContent = 'Beyond audio end';
    tags.append(warning);
  }
  bindRowActions(row, segment, number - 1);
  row.addEventListener('focusin', () => selectSegment(segment.id));
  row.addEventListener('click', () => selectSegment(segment.id));
  return row;
}

function bindRowActions(row, segment, index) {
  const next = sorted[index + 1];
  const actions = row.querySelector('.row-actions');
  const note = actions.querySelector('.row-add-note');
  const showNote = (message) => { note.hidden = false; note.textContent = message; };
  actions.onclick = (event) => event.stopPropagation();

  actions.querySelector('.row-delete').onclick = () => {
    mutate(() => {
      project.segments = project.segments.filter(({ id }) => id !== segment.id);
      if (selected === segment.id) selected = next?.id ?? sorted[index - 1]?.id ?? null;
    });
    showToast('Segment deleted', true);
  };

  actions.querySelector('.row-split').onclick = () => splitSegment(segment, row.querySelector('textarea'), showNote);

  const merge = actions.querySelector('.row-merge');
  const mergedEnd = next ? Math.max(segment.end, next.end) : segment.end;
  merge.disabled = !next || (overlappingIds.size > 0 && sorted.some((other) =>
    other !== segment && other !== next && other.start < mergedEnd && other.end > segment.start));
  if (merge.disabled) merge.title = next ? 'Adjust overlaps before merging' : 'No next segment';
  merge.onclick = () => {
    mutate(() => {
      segment.end = mergedEnd;
      segment.text = [segment.text.trimEnd(), next.text.trimStart()].filter(Boolean).join(' ');
      segment.tags = [...new Set([...segment.tags, ...next.tags])];
      project.segments = project.segments.filter(({ id }) => id !== next.id);
      selected = segment.id;
    });
    showToast('Segments merged', true);
  };

  actions.querySelector('.row-add').onclick = () => {
    const start = segment.end;
    const gap = getTimelineGap(sorted, start, duration || Infinity);
    if (!gap || gap.end - start < 1 - 1e-9) {
      showNote('Timestamp too short');
      return;
    }
    selectSegment(segment.id);
    addSegment(start, Math.min(start + 1, gap.end));
  };
}

function splitSegment(segment, field, showNote) {
  const caret = field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd;
  const insideTag = [...transcriptTags, '[BG SPEECH]'].some((tag) => {
    const tagStart = field.value.lastIndexOf(tag, caret - 1);
    return tagStart >= 0 && tagStart < caret && caret < tagStart + tag.length;
  });
  const leftText = field.value.slice(0, caret).trimEnd();
  const rightText = field.value.slice(caret).trimStart();
  if (insideTag || !leftText || !rightText) {
    showNote(insideTag ? 'Place the cursor outside the tag' : 'Place the cursor inside the transcript');
    field.focus({ preventScroll: true });
    return;
  }

  const firstMillisecond = Math.round(segment.start * 1000);
  const lastMillisecond = Math.round(segment.end * 1000);
  if (lastMillisecond - firstMillisecond < 2) {
    showNote('Timestamp too short to split');
    return;
  }

  const playhead = duration ? audio.currentTime : cursor;
  const ratio = leftText.length / (leftText.length + rightText.length);
  const estimatedTime = segment.start + (segment.end - segment.start) * ratio;
  const target = playhead > segment.start && playhead < segment.end ? playhead : estimatedTime;
  const splitTime = clamp(Math.round(target * 1000), firstMillisecond + 1, lastMillisecond - 1) / 1000;
  const right = { ...segment, id: newId(), start: splitTime, text: rightText };
  mutate(() => {
    segment.end = splitTime;
    segment.text = leftText;
    segment.tags = [];
    project.segments.push(right);
    selected = right.id;
  });
  selectSegment(right.id, { revealRow: true });
  const nextField = rowNodes.get(right.id)?.querySelector('textarea');
  nextField?.focus({ preventScroll: true });
  nextField?.setSelectionRange(0, 0);
  showToast('Segment split', true);
}

function selectSegment(id, { jump = false, revealRow = false } = {}) {
  const segment = segmentById(id);
  if (!segment) return;
  if (selected !== id) {
    rowNodes.get(selected)?.classList.remove('is-selected');
    selected = id;
    rowNodes.get(id)?.classList.add('is-selected');
    waveform.setSelected(id);
  }
  if (jump) seek(segment.start, { reveal: revealRow });
  if (!revealRow) return;
  let index = matchingSegments().findIndex((item) => item.id === id);
  if (index < 0) {
    speakerFilter = '';
    query = '';
    $('search').value = '';
    index = sorted.findIndex((item) => item.id === id);
    renderSpeakers();
    renderRows();
  }
  if (index < visibleStart || index >= visibleLimit) {
    visibleStart = Math.floor(index / pageSize) * pageSize;
    visibleLimit = visibleStart + pageSize;
    renderRows();
  }
  rowNodes.get(id)?.scrollIntoView({ block: 'nearest' });
}

function reviewOverlap() {
  const id = overlappingIds.values().next().value;
  if (!id) return;
  selectSegment(id, { jump: true, revealRow: true });
  rowNodes.get(id)?.querySelector('.time-group input').focus({ preventScroll: true });
}

function updateTimes(id, start, end) {
  const segment = segmentById(id);
  if (!segment) return false;
  if (segment.start === start && segment.end === end) return true;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
    showToast('Enter a valid start and an end time after it.');
    return false;
  }
  if (duration > 0 && end > duration + .001 && end > segment.end) {
    showToast(`End time must fit within the ${formatTime(duration)} audio.`);
    return false;
  }
  const increasesOverlap = sorted.some((other) => {
    if (other.id === id) return false;
    const overlapStart = Math.max(start, other.start);
    const overlapEnd = Math.min(end, other.end);
    return overlapStart < overlapEnd && (overlapStart < Math.max(segment.start, other.start) || overlapEnd > Math.min(segment.end, other.end));
  });
  if (increasesOverlap) {
    showToast('That time overlaps another segment. Choose a boundary or a gap.');
    return false;
  }
  mutate(() => {
    segment.start = start;
    segment.end = end;
  });
  return true;
}

function addSegment(start = cursor, end, { fromTimeline = false } = {}) {
  if (end === undefined) {
    const gap = getTimelineGap(sorted, start, duration || Infinity);
    if (!gap || gap.end <= start) {
      showToast('Move the playhead to a gap to add a segment.');
      return;
    }
    end = Math.min(start + 5, gap.end);
  }
  if (duration) end = Math.min(end, duration);
  if (end <= start || sorted.some((segment) => start < segment.end && end > segment.start)) return;
  const id = newId();
  mutate(() => {
    if (!project.speakers.length) project.speakers.push('Speaker 1');
    const speaker = speakerFilter || segmentById(selected)?.speaker || project.speakers[0];
    project.segments.push({ id, start, end, speaker, text: '', tags: [] });
    selected = id;
  });
  selectSegment(id, { jump: fromTimeline, revealRow: true });
  rowNodes.get(id)?.querySelector(fromTimeline ? 'select' : 'textarea').focus({ preventScroll: true });
}

function closePopup() {
  popup.hidden = true;
  popupAnchor?.setAttribute('aria-expanded', 'false');
  popupAnchor = null;
}

function placePopup(anchor) {
  popup.hidden = false;
  popupAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  const bounds = anchor.getBoundingClientRect();
  const top = bounds.bottom + 5 + popup.offsetHeight < window.innerHeight ? bounds.bottom + 5 : Math.max(6, bounds.top - popup.offsetHeight - 5);
  popup.style.left = `${clamp(bounds.right - popup.offsetWidth, 6, window.innerWidth - popup.offsetWidth - 6)}px`;
  popup.style.top = `${top}px`;
}

function popupButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = action;
  return button;
}

function openTags(anchor, segment) {
  closePopup();
  const text = rowNodes.get(segment.id)?.querySelector('textarea');
  if (!text) return;
  const selectionStart = text.selectionStart;
  const selectionEnd = text.selectionEnd;
  const preset = document.createElement('div');
  preset.className = 'quick-tags';
  const add = (tag) => {
    const before = text.value.slice(0, selectionStart);
    const after = text.value.slice(selectionEnd);
    const leadingSpace = before && !/\s$/u.test(before) ? ' ' : '';
    const trailingSpace = after && !/^[\s.,!?;:…।॥)\]}]/u.test(after) ? ' ' : '';
    const insertion = `${leadingSpace}${tag}${trailingSpace}`;
    closePopup();
    mutate(() => {
      text.setRangeText(insertion, selectionStart, selectionEnd, 'end');
      segment.text = text.value;
    }, { rebuild: false });
    scheduleTextFit();
    text.focus({ preventScroll: true });
  };
  for (const tag of transcriptTags) {
    preset.append(popupButton(tag, () => add(tag)));
  }
  popup.replaceChildren(preset);
  placePopup(anchor);
  preset.firstElementChild.focus({ preventScroll: true });
}

function openEditor({ title, description, label, value, action }) {
  $('edit-title').textContent = title;
  $('edit-description').textContent = description;
  $('edit-description').hidden = !description;
  $('edit-label').textContent = label;
  $('edit-input').value = value;
  $('edit-error').hidden = true;
  editAction = action;
  $('edit-dialog').showModal();
  $('edit-input').select();
}

function editSpeaker(previous = '') {
  let index = 1;
  while (project.speakers.includes(`Speaker ${index}`)) index++;
  openEditor({
    title: previous ? 'Rename speaker' : 'Add a speaker',
    description: previous ? 'The label will update on every matching segment.' : 'Choose a label you can recognize while listening.',
    label: 'Speaker label', value: previous || `Speaker ${index}`,
    action: (value) => {
      if (value === previous) return '';
      if (project.speakers.some((label) => label.toLocaleLowerCase() === value.toLocaleLowerCase() && label !== previous)) return 'A speaker with that label already exists.';
      mutate(() => {
        if (previous) {
          project.speakers = project.speakers.map((name) => name === previous ? value : name);
          for (const segment of project.segments) if (segment.speaker === previous) segment.speaker = value;
          if (speakerFilter === previous) speakerFilter = value;
        } else project.speakers.push(value);
      });
      return '';
    },
  });
}

function setWaveStatus(message, hint = message) {
  $('wave-status').textContent = message;
  waveform.setStatus(hint);
}

function seek(seconds, { stopAt = null, id = null, reveal = true } = {}) {
  if (!Number.isFinite(seconds)) return;
  playUntil = stopAt;
  playSegmentId = id;
  cursor = clamp(seconds, 0, duration || Math.max(projectEnd(), seconds));
  if (duration && !mediaProblem) audio.currentTime = cursor;
  waveform.setCurrentTime(cursor);
  if (reveal) waveform.reveal(cursor);
  paintTransport();
  paintPlayingRows();
}

async function startPlayback() {
  if (!duration || mediaProblem) return;
  try { await audio.play(); }
  catch { showToast('Playback could not start. Try importing a supported audio file.'); }
}

function togglePlayback() {
  playUntil = null;
  playSegmentId = null;
  if (audio.paused) {
    if (cursor >= duration) seek(0);
    startPlayback();
  } else audio.pause();
}

function playRow(id) {
  const segment = segmentById(id);
  if (!segment || !duration || segment.start >= duration) return;
  selectSegment(id);
  if (!audio.paused && playSegmentId === id) { audio.pause(); return; }
  seek(segment.start, { stopAt: Math.min(segment.end, duration), id });
  startPlayback();
}

function paintTransport() {
  const playing = !audio.paused && !audio.ended;
  $('current-time').textContent = formatTime(cursor);
  paintIcon($('play'), playing ? 'pause' : 'play');
  $('play').setAttribute('aria-label', playing ? 'Pause audio' : 'Play audio');
  $('play').disabled = !duration || mediaProblem;
  $('back').disabled = !(duration || sorted.length);
  $('forward').disabled = !(duration || sorted.length);
}

function paintPlayingRows() {
  const next = new Set();
  if (!audio.paused && !audio.ended) {
    for (const row of rowNodes.values()) {
      if (cursor >= Number(row.dataset.start) && cursor < Number(row.dataset.end)) next.add(row);
    }
  }
  for (const row of activeIds) if (!next.has(row)) row.classList.remove('is-playing');
  for (const row of next) if (!activeIds.has(row)) row.classList.add('is-playing');
  activeIds = next;
  for (const [id, row] of rowNodes) {
    const button = row.querySelector('.row-play');
    const shouldPause = id === playSegmentId && !audio.paused;
    if (button.dataset.playing !== String(shouldPause)) {
      button.dataset.playing = String(shouldPause);
      paintIcon(button, shouldPause ? 'pause' : 'play');
      button.setAttribute('aria-label', `${shouldPause ? 'Pause' : 'Play'} ${row.getAttribute('aria-label').toLowerCase()}`);
    }
  }
}

let playbackFrame;
function updatePlayback() {
  if (duration) cursor = audio.currentTime;
  if (!audio.paused && playUntil !== null && cursor >= playUntil) {
    const end = playUntil;
    audio.pause();
    audio.currentTime = cursor = end;
    playUntil = null;
    playSegmentId = null;
  }
  waveform.setCurrentTime(cursor);
  $('current-time').textContent = formatTime(cursor);
}

function playFrame() {
  playbackFrame = null;
  updatePlayback();
  if (!audio.paused && !audio.ended) playbackFrame = requestAnimationFrame(playFrame);
}

function persistImport(blob) {
  clearTimeout(saveTimer);
  const version = ++saveVersion;
  const snapshot = structuredClone(project);
  paintSaveStatus('Saving…');
  storageProblem = false;
  queuedAudioWrite = queuedAudioWrite.then(async () => {
    try {
      await saveProjectWithAudio(snapshot, blob);
    } catch {
      storageProblem = Boolean(blob);
      try { await saveProjectWithAudio(snapshot, null); }
      catch {
        if (saveVersion === version) paintSaveStatus('Local save failed · export to keep edits', true);
        return;
      }
    }
    savedVersion = Math.max(savedVersion, version);
    if (saveVersion === version) paintSaveStatus(storageProblem ? 'Transcript saved · audio needs reimport' : 'Saved locally', storageProblem);
  });
  return queuedAudioWrite;
}

function setMedia(blob, peaks = null) {
  peakController?.abort();
  const controller = new AbortController();
  peakController = controller;
  audio.pause();
  cursor = duration = 0;
  mediaProblem = false;
  playUntil = playSegmentId = null;
  mediaBlob = blob;
  if (mediaSource.startsWith('blob:')) URL.revokeObjectURL(mediaSource);
  mediaSource = project.demo ? demoAudio : blob ? URL.createObjectURL(blob) : '';
  waveform.setDuration(0);
  waveform.setCurrentTime(0);
  waveform.setPeaks(peaks);
  setZoom(defaultZoom, 0);
  $('timeline-scroll').scrollLeft = 0;
  if (mediaSource) audio.src = mediaSource;
  else audio.removeAttribute('src');
  audio.load();
  if (!mediaSource) {
    setWaveStatus('', project.audioName ? 'Import the audio file again to restore playback' : 'Import an audio file to see its waveform');
    return;
  }
  if (peaks) { setWaveStatus(''); return; }
  setWaveStatus('Building waveform…');
  buildWaveform(blob, controller, project.demo);
}

async function buildWaveform(blob, controller, demo) {
  const { signal } = controller;
  try {
    if (!blob && demo) {
      const response = await fetch(demoAudio, { signal });
      if (!response.ok) throw new Error('Sample audio is unavailable.');
      blob = await response.blob();
    }
    let lastPercent = -10;
    const peaks = await extractPeaks(blob, {
      signal,
      onProgress: (fraction) => {
        if (signal.aborted || mediaProblem) return;
        const percent = Math.round(fraction * 100);
        if (percent - lastPercent >= 10) {
          lastPercent = percent;
          setWaveStatus(`Building waveform ${percent}%…`, 'Building waveform…');
        }
      },
    });
    if (signal.aborted || mediaProblem) return;
    waveform.setPeaks(peaks);
    setWaveStatus('');
    if (!demo) {
      await queuedAudioWrite;
      if (!signal.aborted && !storageProblem) await savePeaks(peaks).catch(() => {});
    }
  } catch {
    if (!signal.aborted && !mediaProblem) setWaveStatus('Waveform unavailable', 'Waveform unavailable for this audio');
  }
}

function openImport() {
  $('import-form').reset();
  selectedAudioFile = selectedTranscriptFile = undefined;
  $('audio-pick-label').textContent = 'Choose or drop an audio file';
  $('transcript-pick-label').textContent = 'Choose or drop TXT, SRT or VTT';
  $('import-error').hidden = true;
  $('import-dialog').showModal();
}

function chooseFile(kind, file) {
  if (kind === 'audio') selectedAudioFile = file;
  else selectedTranscriptFile = file;
  $(`${kind}-pick-label`).textContent = file?.name || (kind === 'audio' ? 'Choose or drop an audio file' : 'Choose or drop TXT, SRT or VTT');
  $('import-error').hidden = true;
}

function importError(message) {
  $('import-error').textContent = message;
  $('import-error').hidden = !message;
}

function confirmation(title, description, action) {
  const dialog = $('confirm-dialog');
  $('confirm-title').textContent = title;
  $('confirm-description').textContent = description;
  $('confirm-action').textContent = action;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
}

async function importFiles(event) {
  event.preventDefault();
  const audioFile = selectedAudioFile;
  const textFile = selectedTranscriptFile;
  importError('');
  if (!audioFile && !textFile) { importError('Choose an audio file or a transcript file.'); return; }
  if (audioFile && (!audioFile.size || !/^(audio\/|video\/mp4$)/i.test(audioFile.type) && !/\.(?:wav|mp3|m4a|aac|flac|ogg|oga|opus|webm|mp4|wma|aiff|aif)$/i.test(audioFile.name))) {
    importError('Choose a supported audio file such as MP3, WAV, M4A, FLAC or OGG.');
    return;
  }
  const submit = $('import-confirm');
  submit.disabled = true;
  try {
    let parsed;
    if (textFile) {
      const bytes = await textFile.arrayBuffer();
      const bom = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2));
      const encoding = bom[0] === 0xff && bom[1] === 0xfe ? 'utf-16le' : bom[0] === 0xfe && bom[1] === 0xff ? 'utf-16be' : 'utf-8';
      const input = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      parsed = parseTranscript(input);
      if (!parsed.segments.length) { importError('The transcript file has no segments.'); return; }
      if (!project.demo && project.segments.length && !await confirmation('Replace the transcript?', 'The imported transcript will replace the current segments and speaker labels.', 'Replace transcript')) return;
    }
    const starting = project.demo;
    const transcriptName = textFile?.name ?? (starting ? '' : project.transcriptName);
    const audioName = audioFile?.name || (starting ? '' : project.audioName);
    const titleSource = (textFile?.name || audioFile?.name || transcriptName).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    const replaceMedia = Boolean(audioFile || starting);
    const blob = audioFile || (starting ? null : mediaBlob);
    if (starting) project = { demo: false, title: titleSource || 'Transcript review', audioName, transcriptName, segments: [], speakers: [] };
    else project = { ...project, title: project.title || titleSource, audioName, transcriptName };
    if (parsed) { project.segments = parsed.segments; project.speakers = parsed.speakers; }
    selected = project.segments[0]?.id ?? null;
    speakerFilter = query = '';
    $('search').value = '';
    visibleStart = 0;
    visibleLimit = pageSize;
    undoStack = []; redoStack = [];
    showNotice(parsed?.warnings.join(' ') || '');
    $('import-dialog').close();
    if (replaceMedia) {
      persistImport(blob);
      setMedia(blob);
    } else queueSave();
    renderProject();
    window.scrollTo({ top: 0 });
    showToast(audioFile && parsed ? 'Audio and transcript imported' : audioFile ? 'Audio imported' : 'Transcript imported');
  } catch {
    importError('The transcript could not be read. Try a UTF-8 TXT, SRT or VTT file.');
  } finally { submit.disabled = false; }
}

function exportTranscript() {
  if (!sorted.length) return;
  if (overlappingIds.size) {
    reviewOverlap();
    showToast('Resolve the overlapping time ranges before exporting.');
    return;
  }
  const data = serializeTranscript(sortedSegments());
  const blob = new Blob([data], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${project.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim() || 'transcript'}-reviewed.txt`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  flushSave();
  showToast('Reviewed transcript exported');
}

for (const button of document.querySelectorAll('[data-open-import]')) button.onclick = openImport;
for (const button of document.querySelectorAll('[data-close-dialog]')) button.onclick = () => button.closest('dialog').close();
$('import-form').onsubmit = importFiles;
for (const kind of ['audio', 'transcript']) {
  $(`${kind}-input`).onchange = (event) => chooseFile(kind, event.target.files[0]);
  const zone = $(`${kind}-drop`);
  zone.ondragover = (event) => { event.preventDefault(); zone.classList.add('dragging'); };
  zone.ondragleave = () => zone.classList.remove('dragging');
  zone.ondrop = (event) => { event.preventDefault(); zone.classList.remove('dragging'); chooseFile(kind, event.dataTransfer.files[0]); };
}
$('edit-form').onsubmit = (event) => {
  event.preventDefault();
  const value = $('edit-input').value.trim();
  const error = !value ? 'Enter a name.' : editAction(value);
  if (error) { $('edit-error').textContent = error; $('edit-error').hidden = false; }
  else $('edit-dialog').close();
};
$('add-speaker').onclick = () => editSpeaker();
$('all-speakers').onclick = () => setSpeakerFilter('');
$('shortcuts').onclick = () => $('help-dialog').showModal();
$('export').onclick = exportTranscript;
$('review-overlap').onclick = reviewOverlap;
$('close-notice').onclick = () => showNotice('');
$('add-segment').onclick = () => addSegment();
$('search').oninput = (event) => {
  query = event.target.value.trim().toLocaleLowerCase();
  visibleStart = 0;
  visibleLimit = pageSize;
  renderRows();
};
$('load-earlier').onclick = () => { visibleStart = Math.max(0, visibleStart - pageSize); renderRows(); };
$('load-more').onclick = () => { visibleLimit += pageSize; renderRows(); };
$('mobile-sidebar').onclick = () => {
  const open = $('sidebar').classList.toggle('is-open');
  $('mobile-sidebar').setAttribute('aria-expanded', String(open));
};
$('zoom-out').onclick = () => setZoom(zoom / 1.6);
$('zoom-in').onclick = () => setZoom(zoom * 1.6);
$('zoom-fit').onclick = () => setZoom(1);
$('play').onclick = togglePlayback;
$('back').onclick = () => seek(cursor - 5);
$('forward').onclick = () => seek(cursor + 5);
$('speed').onchange = (event) => { audio.playbackRate = Number(event.target.value); };
$('mute').onclick = () => {
  audio.muted = !audio.muted;
  paintIcon($('mute'), audio.muted ? 'muted' : 'volume');
  $('mute').setAttribute('aria-pressed', String(audio.muted));
  $('mute').setAttribute('aria-label', audio.muted ? 'Unmute audio' : 'Mute audio');
};

function setAudioDuration() {
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  if (duration === audio.duration) return;
  duration = audio.duration;
  cursor = audio.currentTime;
  waveform.setDuration(duration);
  audio.playbackRate = Number($('speed').value);
  renderProject();
}
audio.addEventListener('loadedmetadata', setAudioDuration);
audio.addEventListener('durationchange', setAudioDuration);
audio.addEventListener('error', () => {
  if (!mediaSource) return;
  mediaProblem = true;
  peakController?.abort();
  setWaveStatus('Playback unavailable', 'Try a browser-supported audio file such as MP3 or WAV');
  renderProject();
});
audio.addEventListener('play', () => {
  paintTransport();
  if (!playbackFrame) playbackFrame = requestAnimationFrame(playFrame);
});
audio.addEventListener('pause', () => { paintTransport(); paintPlayingRows(); });
audio.addEventListener('ended', () => { playUntil = playSegmentId = null; paintTransport(); paintPlayingRows(); });
audio.addEventListener('timeupdate', () => { updatePlayback(); paintPlayingRows(); });

document.addEventListener('pointerdown', (event) => {
  if (!popup.hidden && !popup.contains(event.target) && !popupAnchor?.contains(event.target)) closePopup();
});
document.addEventListener('scroll', () => { if (!popup.hidden) closePopup(); }, true);
window.addEventListener('resize', closePopup);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !popup.hidden) { const anchor = popupAnchor; closePopup(); anchor?.focus(); return; }
  if (document.querySelector('dialog[open]') || event.defaultPrevented || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) restoreHistory(redoStack, undoStack);
    else restoreHistory(undoStack, redoStack);
    return;
  }
  if (event.target.closest?.('button')) return;
  if (event.code === 'Space') { event.preventDefault(); togglePlayback(); }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); seek(cursor + (event.key === 'ArrowLeft' ? -5 : 5)); }
  if (event.key === '?') $('help-dialog').showModal();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
window.addEventListener('pagehide', flushSave);

let saved;
try { saved = await loadProject(); }
catch { paintSaveStatus('Local storage unavailable', true); }
if (saved?.project) {
  project = saved.project;
  selected = project.segments[0]?.id ?? null;
  if (project.audioName && !project.demo && !saved.audio) {
    storageProblem = true;
    paintSaveStatus('Transcript saved · audio needs reimport', true);
  } else paintSaveStatus('Saved locally');
}
setMedia(saved?.audio, saved?.peaks);
renderProject();
