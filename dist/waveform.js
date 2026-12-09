const MIN_SEGMENT = 0.01;
const RULER_HEIGHT = 30;
const TRACK_HEIGHT = 27;
const MAX_TRACKS = 7;
const MAX_SCROLL_WIDTH = 16_000_000;
const DOUBLE_TAP_MS = 420;
const DOUBLE_TAP_DISTANCE = 26;
const REGION_DOUBLE_CLICK_MS = 550;

const DEFAULT_COLORS = {
  bg: '#f8fafc',
  ruler: '#f1f5f9',
  grid: '#dce4ee',
  baseline: '#c7d3e4',
  ink: '#212b3d',
  muted: '#66778d',
  accent: '#5548e6',
  signal: '#818cf8',
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function getTimelineGap(segments, time, duration) {
  if (!Number.isFinite(time) || time < 0 || time > duration) return null;
  let start = 0;
  let end = duration;
  for (const segment of segments) {
    if (!(segment.end > segment.start)) continue;
    if (segment.start < time && segment.end > time) return null;
    if (segment.end <= time) start = Math.max(start, segment.end);
    if (segment.start >= time) end = Math.min(end, segment.start);
  }
  return end > start ? { start, end } : null;
}

export function getSegmentEdgeBounds(segments, segment, edge, duration) {
  const movingStart = edge === 'start';
  let min = movingStart ? Math.min(0, segment.start) : Math.min(segment.end, segment.start + MIN_SEGMENT);
  let max = movingStart ? Math.max(segment.start, segment.end - MIN_SEGMENT) : Math.max(duration, segment.end);
  for (const other of segments) {
    if (other === segment || (segment.id != null && other.id === segment.id) || !(other.end > other.start)) continue;
    // An edge already inside an imported overlap can retreat without increasing that overlap.
    if (movingStart && other.start < segment.start) {
      min = Math.max(min, Math.min(segment.start, other.end));
    } else if (!movingStart && other.end > segment.end) {
      max = Math.min(max, Math.max(segment.end, other.start));
    }
  }
  return { min, max };
}

function labelTime(seconds, decimals = 0) {
  const multiplier = 10 ** decimals;
  const total = Math.round(Math.max(0, seconds) * multiplier);
  const units = Math.floor(total / multiplier);
  const minutes = Math.floor(units / 60);
  const hours = Math.floor(minutes / 60);
  const pad = (value) => String(value).padStart(2, '0');
  const clock = `${pad(minutes % 60)}:${pad(units % 60)}`;
  const fraction = decimals ? `.${String(total % multiplier).padStart(decimals, '0')}` : '';
  return hours ? `${pad(hours)}:${clock}${fraction}` : `${clock}${fraction}`;
}

function tickInterval(secondsPerPixel) {
  const desired = secondsPerPixel * 87;
  const power = 10 ** Math.floor(Math.log10(desired));
  const scaled = desired / power;
  if (desired >= 45) {
    const periods = [60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400];
    return periods.find((period) => period >= desired) ?? Math.ceil(desired / 86400) * 86400;
  }
  return ([1, 2, 2.5, 5, 10].find((step) => step >= scaled) ?? 10) * power;
}

function roundedRect(context, x, y, width, height, radius) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
}

function peakLevels(peaks) {
  if (!peaks?.min?.length || peaks.min.length !== peaks.max?.length) return [];
  const levels = [{ min: peaks.min, max: peaks.max, stride: 1 }];
  let previous = levels[0];
  while (previous.min.length > 256) {
    const count = Math.ceil(previous.min.length / 2);
    const min = new Float32Array(count);
    const max = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const a = i * 2;
      const b = Math.min(a + 1, previous.min.length - 1);
      min[i] = Math.min(previous.min[a], previous.min[b]);
      max[i] = Math.max(previous.max[a], previous.max[b]);
    }
    previous = { min, max, stride: previous.stride * 2 };
    levels.push(previous);
  }
  return levels;
}

export class Waveform {
  constructor({ canvas, scroll, spacer, audio, onSeek, onSelect, onResize, onMove, onCreate, onZoom }) {
    this.canvas = canvas;
    this.scroll = scroll;
    this.spacer = spacer;
    this.audio = audio;
    this.onSeek = onSeek;
    this.onSelect = onSelect;
    this.onResize = onResize;
    this.onMove = onMove;
    this.onCreate = onCreate;
    this.onZoom = onZoom;
    this.context = canvas.getContext('2d');
    this.background = document.createElement('canvas');
    this.backgroundContext = this.background.getContext('2d');
    this.duration = 0;
    this.total = 0;
    this.zoom = 1;
    this.cursor = 0;
    this.segments = [];
    this.segmentEnds = [];
    this.levels = [];
    this.regionBoxes = [];
    this.trackCount = 1;
    this.status = '';
    this.dirty = true;

    canvas.tabIndex = canvas.tabIndex < 0 ? 0 : canvas.tabIndex;
    canvas.setAttribute('role', 'slider');
    canvas.setAttribute('aria-valuemin', '0');
    if (!canvas.hasAttribute('aria-label')) canvas.setAttribute('aria-label', 'Audio timeline');
    scroll.addEventListener('scroll', () => this.invalidate(), { passive: true });
    canvas.addEventListener('pointerdown', (event) => this.startPointer(event));
    canvas.addEventListener('pointermove', (event) => this.movePointer(event));
    canvas.addEventListener('pointerup', (event) => this.endPointer(event));
    canvas.addEventListener('pointercancel', (event) => this.endPointer(event, true));
    canvas.addEventListener('lostpointercapture', (event) => this.restorePointerCapture(event));
    canvas.addEventListener('keydown', (event) => this.keySeek(event));
    canvas.addEventListener('blur', () => this.clearRegionGesture());
    canvas.addEventListener('wheel', (event) => this.wheelZoom(event), { passive: false });
    for (const event of ['playing', 'pause', 'seeked', 'timeupdate', 'ended']) {
      audio.addEventListener(event, () => this.render());
    }
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  setSegments(segments, colors) {
    this.clearRegionGesture();
    this.colors = colors;
    const ends = [];
    this.segmentEnds = [];
    this.segments = segments.filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end) && end >= start)
      .map((segment) => ({ ...segment }))
      .sort((a, b) => a.start - b.start || a.end - b.end);
    let furthest = 0;
    for (const segment of this.segments) {
      const openTrack = ends.findIndex((end) => end <= segment.start);
      let track = openTrack < 0 ? ends.length : openTrack;
      if (track >= MAX_TRACKS) track = MAX_TRACKS - 1;
      ends[track] = Math.max(ends[track] ?? 0, segment.end);
      segment.track = track;
      furthest = Math.max(furthest, segment.end);
      this.segmentEnds.push(furthest);
    }
    this.trackCount = Math.max(1, ends.length);
    this.total = Math.max(this.duration, furthest);
    this.updateScale();
  }

  setSelected(id) {
    if (this.selected === id) return;
    this.clearRegionGesture();
    this.selected = id;
    this.invalidate();
  }

  setDuration(seconds) {
    const duration = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    if (duration !== this.duration) this.clearRegionGesture();
    this.duration = duration;
    this.total = Math.max(this.duration, this.segmentEnds.at(-1) ?? 0);
    this.cursor = clamp(this.cursor, 0, this.duration || this.total);
    this.updateScale();
  }

  setCurrentTime(seconds) {
    this.cursor = clamp(seconds, 0, this.duration || this.total);
    this.render();
  }

  setPeaks(peaks) {
    this.peakDuration = peaks?.duration;
    this.levels = peakLevels(peaks);
    this.invalidate();
  }

  setStatus(message) {
    this.status = message ?? '';
    this.invalidate();
  }

  setZoom(value, anchorX) {
    const nextZoom = Math.max(1, Number(value));
    if (!Number.isFinite(nextZoom) || nextZoom === this.zoom) return;
    const cursorX = this.screenX(this.currentTime());
    const anchor = anchorX ?? (cursorX >= 0 && cursorX < this.width ? cursorX : this.width / 2);
    const anchorTime = this.timeAt(anchor);
    this.zoom = nextZoom;
    this.updateScale();
    this.scroll.scrollLeft = anchorTime * this.scale - anchor;
    this.invalidate();
  }

  reveal(seconds) {
    if (this.pointer && this.pointer.kind !== 'seek') return;
    const x = this.screenX(seconds);
    if (x < 22 || x > this.width - 22) {
      const before = this.scroll.scrollLeft;
      this.scroll.scrollLeft = seconds * this.scale - this.width * 0.22;
      if (this.scroll.scrollLeft !== before) this.dirty = true;
    }
    this.render();
  }

  render() {
    if (!this.frame) this.frame = requestAnimationFrame(() => this.draw());
  }

  invalidate() {
    this.dirty = true;
    this.render();
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.ratio = Math.min(window.devicePixelRatio || 1, 2);
    const pixelWidth = Math.round(this.width * this.ratio);
    const pixelHeight = Math.round(this.height * this.ratio);
    this.canvas.width = this.background.width = pixelWidth;
    this.canvas.height = this.background.height = pixelHeight;
    this.updateScale();
  }

  updateScale() {
    const width = Math.min(MAX_SCROLL_WIDTH, Math.ceil((this.width || 1) * this.zoom));
    this.scale = width / (this.total || 1);
    this.spacer.style.width = `${width}px`;
    this.spacer.style.height = '0px';
    this.canvas.setAttribute('aria-valuemax', String(this.duration || this.total));
    this.invalidate();
  }

  currentTime() {
    return this.audio.readyState > 0 ? this.audio.currentTime : this.cursor;
  }

  timeAt(x) {
    return clamp((x + this.scroll.scrollLeft) / (this.scale || 1), 0, this.total);
  }

  screenX(seconds) {
    return seconds * this.scale - this.scroll.scrollLeft;
  }

  colorFor(speaker, theme) {
    const value = this.colors instanceof Map ? this.colors.get(speaker) : this.colors?.[speaker];
    return (typeof value === 'string' ? value : value?.color) ?? theme.accent;
  }

  draw() {
    this.frame = 0;
    if (!this.width || !this.height || !this.context || !this.backgroundContext) return;
    const current = this.currentTime();
    const playing = !this.audio.paused && !this.audio.ended;
    if (playing && !this.pointer && !this.lastRegionTap && !this.armedMove) {
      const x = this.screenX(current);
      if (x < 0 || x > this.width * 0.94) {
        const before = this.scroll.scrollLeft;
        this.scroll.scrollLeft = current * this.scale - this.width * 0.19;
        if (this.scroll.scrollLeft !== before) this.dirty = true;
      }
    }
    if (this.dirty) this.drawBackground();
    const context = this.context;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.drawImage(this.background, 0, 0);
    context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    if (this.total) this.drawPlayhead(context, current);
    const readableTime = labelTime(current, playing ? 0 : 2);
    if (readableTime !== this.accessibleTime) {
      this.accessibleTime = readableTime;
      this.canvas.setAttribute('aria-valuenow', String(current));
      this.canvas.setAttribute('aria-valuetext', readableTime);
    }
    if (playing) this.render();
  }

  drawBackground() {
    this.dirty = false;
    const context = this.backgroundContext;
    const style = getComputedStyle(this.canvas);
    const theme = {};
    for (const [key, defaultValue] of Object.entries(DEFAULT_COLORS)) {
      theme[key] = style.getPropertyValue(`--wave-${key}`).trim() || defaultValue;
    }
    this.theme = theme;
    const available = Math.max(0, this.height - RULER_HEIGHT);
    const compactHeight = Math.min(16, Math.floor(available * 0.76 / this.trackCount));
    const preferredHeight = Math.floor(available * 0.51 / this.trackCount);
    this.trackHeight = Math.min(TRACK_HEIGHT, Math.max(compactHeight, preferredHeight));
    this.trackTop = this.height - this.trackHeight * this.trackCount;
    context.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    context.fillStyle = theme.bg;
    context.fillRect(0, 0, this.width, this.height);
    context.fillStyle = theme.ruler;
    context.fillRect(0, 0, this.width, RULER_HEIGHT);
    context.fillRect(0, this.trackTop, this.width, this.height - this.trackTop);
    this.drawGrid(context, theme);
    const visible = this.visibleSegments();
    this.drawRegionShading(context, theme, visible);
    this.drawSignal(context, theme);
    this.drawRegions(context, theme, visible);
  }

  visibleSegments() {
    const left = this.timeAt(0);
    const right = this.timeAt(this.width);
    let low = 0;
    let high = this.segmentEnds.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.segmentEnds[middle] < left) low = middle + 1;
      else high = middle;
    }
    const visible = [];
    const edit = this.pointer;
    const editingRegion = edit?.kind === 'resize' || edit?.kind === 'move';
    for (let index = low; index < this.segments.length; index += 1) {
      const segment = this.segments[index];
      if (segment.start > right) break;
      if (segment.end < left) continue;
      if (editingRegion && edit.id === segment.id) continue;
      visible.push(segment);
    }
    if (editingRegion && edit.end >= left && edit.start <= right) {
      visible.push({ ...edit.segment, start: edit.start, end: edit.end });
    }
    if (edit?.kind === 'create' && edit.moved) {
      visible.push({ start: edit.start, end: edit.end, speaker: 'New segment', track: 0, draft: true });
    }
    return visible;
  }

  drawGrid(context, theme) {
    context.strokeStyle = theme.grid;
    context.lineWidth = 1;
    context.beginPath();
    for (const line of [RULER_HEIGHT, this.trackTop]) {
      context.moveTo(0, line - 0.5);
      context.lineTo(this.width, line - 0.5);
    }
    if (this.total > 0) {
      const spacing = tickInterval(1 / this.scale);
      const first = Math.floor(this.timeAt(0) / spacing);
      const last = Math.ceil(this.timeAt(this.width) / spacing);
      const decimals = spacing < 1 ? Math.min(4, Math.ceil(-Math.log10(spacing)) + 1) : 0;
      context.fillStyle = theme.muted;
      context.font = '11px ui-monospace, Consolas, monospace';
      context.textBaseline = 'middle';
      for (let index = first; index <= last; index += 1) {
        const seconds = index * spacing;
        if (seconds > this.total + 0.0001) break;
        const x = Math.round(this.screenX(seconds)) + 0.5;
        if (x < 0 || x > this.width) continue;
        context.moveTo(x, RULER_HEIGHT - 7);
        context.lineTo(x, this.height);
        if (x < this.width - 40) context.fillText(labelTime(seconds, decimals), x + 6, RULER_HEIGHT / 2);
      }
    }
    context.stroke();
  }

  drawRegionShading(context, theme, visible) {
    for (const segment of visible) {
      const selected = segment.id === this.selected || segment.draft;
      const left = Math.max(0, this.screenX(segment.start));
      const right = Math.min(this.width, this.screenX(segment.end));
      context.globalAlpha = selected ? 0.19 : 0.06;
      context.fillStyle = this.colorFor(segment.speaker, theme);
      context.fillRect(left, RULER_HEIGHT, Math.max(0, right - left), this.trackTop - RULER_HEIGHT);
      if (selected) {
        context.globalAlpha = 0.56;
        for (const time of [segment.start, segment.end]) {
          const edge = this.screenX(time);
          if (edge >= 0 && edge < this.width) context.fillRect(edge, RULER_HEIGHT, 1, this.trackTop - RULER_HEIGHT);
        }
      }
    }
    context.globalAlpha = 1;
  }

  drawSignal(context, theme) {
    const center = (RULER_HEIGHT + this.trackTop) / 2;
    context.strokeStyle = theme.baseline;
    context.beginPath();
    context.moveTo(0, center);
    context.lineTo(this.width, center);
    context.stroke();
    const signalDuration = this.peakDuration || this.duration || this.total;
    if (!this.levels.length || !signalDuration) {
      if (this.status) {
        context.font = '13px system-ui, sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        const labelWidth = context.measureText(this.status).width + 22;
        context.fillStyle = theme.bg;
        context.fillRect((this.width - labelWidth) / 2, center - 12, labelWidth, 24);
        context.fillStyle = theme.muted;
        context.fillText(this.status, this.width / 2, center, this.width - 18);
        context.textAlign = 'left';
      }
      return;
    }
    const binsPerSecond = this.levels[0].min.length / signalDuration;
    const binsPerPixel = binsPerSecond / this.scale;
    const levelIndex = clamp(Math.floor(Math.log2(binsPerPixel)) - 1, 0, this.levels.length - 1);
    const { min, max, stride } = this.levels[levelIndex];
    const firstBin = this.scroll.scrollLeft * binsPerPixel / stride;
    const step = binsPerPixel / stride;
    const amplitude = Math.max(1, (this.trackTop - RULER_HEIGHT) / 2 - 7);
    context.strokeStyle = theme.signal;
    context.beginPath();
    for (let pixel = 0; pixel < this.width; pixel += 1) {
      const a = Math.floor(firstBin + pixel * step);
      if (a >= min.length) break;
      const b = Math.min(min.length, Math.ceil(firstBin + (pixel + 1) * step));
      let low = 0;
      let high = 0;
      for (let i = a; i < b; i += 1) {
        low = Math.min(low, min[i]);
        high = Math.max(high, max[i]);
      }
      if (high - low < 0.002) continue;
      context.moveTo(pixel + 0.5, center - high * amplitude - 0.35);
      context.lineTo(pixel + 0.5, center - low * amplitude + 0.35);
    }
    context.stroke();
  }

  drawRegions(context, theme, visible) {
    this.regionBoxes = [];
    const selected = visible.find((segment) => segment.id === this.selected && !segment.draft);
    for (const segment of visible) {
      if (segment !== selected) this.drawRegion(context, theme, segment);
    }
    if (selected) this.drawRegion(context, theme, selected);
  }

  drawRegion(context, theme, segment) {
    const start = this.screenX(segment.start);
    const end = this.screenX(segment.end);
    const x = Math.max(0, start);
    const width = Math.min(this.width, Math.max(start + 3, end) - 1) - x;
    const y = this.trackTop + segment.track * this.trackHeight + 2;
    const height = this.trackHeight - 4;
    if (width <= 0 || height < 3) return;
    const color = this.colorFor(segment.speaker, theme);
    const selected = segment.id === this.selected || segment.draft;
    context.fillStyle = color;
    context.strokeStyle = color;
    roundedRect(context, x + 0.5, y + 0.5, width, height, Math.min(5, width / 2));
    context.globalAlpha = selected ? 0.28 : 0.15;
    context.fill();
    context.globalAlpha = selected ? 0.98 : 0.55;
    context.stroke();
    context.globalAlpha = 1;
    if (selected && !segment.draft) {
      for (const edge of [start + 2, end - 3]) {
        if (edge >= 0 && edge < this.width) context.fillRect(edge, y + 4, 2, Math.max(2, height - 7));
      }
    }
    if (width > 24 && height >= 11) {
      context.fillStyle = theme.ink;
      context.font = `600 ${height >= 15 ? 11 : 10}px system-ui, sans-serif`;
      context.textBaseline = 'middle';
      const inset = selected ? 7 : 5;
      const labelWidth = width - inset * 2;
      const label = this.regionLabel(context, segment.speaker, labelWidth);
      if (label) context.fillText(label, x + inset, y + height / 2 + 0.5);
    }
    if (!segment.draft) this.regionBoxes.push({ start, end, x, y, width, height, segment });
  }

  regionLabel(context, label, width) {
    if (context.measureText(label).width <= width) return label;
    const characters = [...label];
    while (characters.length > 1) {
      characters.pop();
      const shortened = `${characters.join('')}…`;
      if (context.measureText(shortened).width <= width) return shortened;
    }
    return '';
  }

  drawPlayhead(context, current) {
    const x = Math.round(this.screenX(current)) + 0.5;
    if (x < 0 || x > this.width) return;
    context.strokeStyle = this.theme.accent;
    context.fillStyle = this.theme.accent;
    context.lineWidth = 1.4;
    context.beginPath();
    context.moveTo(x, RULER_HEIGHT - 7);
    context.lineTo(x, this.height);
    context.stroke();
    context.beginPath();
    context.moveTo(x - 5, RULER_HEIGHT - 8);
    context.lineTo(x + 5, RULER_HEIGHT - 8);
    context.lineTo(x, RULER_HEIGHT - 2);
    context.closePath();
    context.fill();
  }

  position(event) {
    const bounds = this.canvas.getBoundingClientRect();
    return { x: clamp(event.clientX - bounds.left, 0, this.width), y: event.clientY - bounds.top };
  }

  hit(x, y) {
    for (let i = this.regionBoxes.length - 1; i >= 0; i -= 1) {
      const box = this.regionBoxes[i];
      const inTrack = y >= box.y - 2 && y <= box.y + box.height + 2;
      const inSignal = y >= RULER_HEIGHT && y < this.trackTop;
      const inBody = inTrack && x >= box.x && x <= box.x + box.width;
      const edgeReach = inBody ? Math.min(6, (box.end - box.start) / 3) : 6;
      if ((inTrack || inSignal) && box.segment.id === this.selected && Math.min(Math.abs(x - box.start), Math.abs(x - box.end)) <= edgeReach) {
        const edge = Math.abs(x - box.start) <= Math.abs(x - box.end) ? 'start' : 'end';
        return { ...box, edge };
      }
      if (inBody) return box;
    }
    return null;
  }

  creationGap(time, y) {
    if (!this.onCreate || y < RULER_HEIGHT || y > this.height) return null;
    const gap = getTimelineGap(this.segments, time, this.duration || this.total);
    return gap && gap.end - gap.start + 1e-9 >= MIN_SEGMENT ? gap : null;
  }

  clearRegionGesture() {
    clearTimeout(this.revealTimer);
    this.revealTimer = undefined;
    this.lastRegionTap = null;
    this.armedMove = null;
    if (this.pointer?.kind === 'move') {
      const { pointerId } = this.pointer;
      this.pointer = null;
      if (this.canvas.hasPointerCapture?.(pointerId)) this.canvas.releasePointerCapture(pointerId);
      this.canvas.style.cursor = 'default';
      this.invalidate();
    }
  }

  regionClicked(id, pointerType, time) {
    this.onSelect?.(id, { jump: true, revealRow: false });
    this.lastRegionTap = { id, pointerType, time };
    this.revealTimer = setTimeout(() => {
      this.revealTimer = undefined;
      this.lastRegionTap = null;
      if (this.selected === id) this.onSelect?.(id, { jump: false, revealRow: true });
    }, REGION_DOUBLE_CLICK_MS);
  }

  cursorAt(x, y) {
    const box = this.hit(x, y);
    if (box?.edge) return 'ew-resize';
    if (box) return this.onMove && box.segment.id === this.selected ? 'grab' : 'pointer';
    return this.total && this.creationGap(this.timeAt(x), y) ? 'crosshair' : 'default';
  }

  startPointer(event) {
    if (event.button !== 0 || this.pointer || !this.total) return;
    const { x, y } = this.position(event);
    const box = this.hit(x, y);
    const pointerType = event.pointerType || 'mouse';
    const touch = pointerType === 'touch';
    const time = this.timeAt(x);
    const gap = !box && this.creationGap(time, y);
    const lastTap = this.lastTouchTap;
    const doubleTap = touch && gap && lastTap && event.timeStamp - lastTap.time <= DOUBLE_TAP_MS &&
      Math.hypot(x - lastTap.x, y - lastTap.y) <= DOUBLE_TAP_DISTANCE;
    this.lastTouchTap = null;
    const regionTap = this.lastRegionTap;
    const moveArm = this.armedMove;
    const regionId = box?.segment.id;
    const recentRegionTap = regionTap?.id === regionId && regionTap?.pointerType === pointerType &&
      event.timeStamp - regionTap.time <= REGION_DOUBLE_CLICK_MS;
    const alreadyArmed = moveArm?.id === regionId && moveArm?.pointerType === pointerType;
    this.clearRegionGesture();
    const pointer = {
      pointerId: event.pointerId, pointerType, x, y, time, scrollLeft: this.scroll.scrollLeft,
      moved: false, threshold: touch ? 6 : 3, touchGap: touch && Boolean(gap),
    };
    if (box?.edge && this.onResize) {
      const { segment, edge } = box;
      const { id, start, end } = segment;
      const bounds = getSegmentEdgeBounds(this.segments, segment, edge, this.duration || this.total);
      Object.assign(pointer, { kind: 'resize', segment, id, edge, start, end, initial: segment[edge], ...bounds });
    } else if (box && this.onMove && regionId === this.selected && (recentRegionTap || alreadyArmed)) {
      const { segment } = box;
      const limit = this.duration || this.total;
      const { min } = getSegmentEdgeBounds(this.segments, segment, 'start', limit);
      const { max } = getSegmentEdgeBounds(this.segments, segment, 'end', limit);
      Object.assign(pointer, { kind: 'move', segment, id: regionId, start: segment.start, end: segment.end, min, max });
      this.canvas.style.cursor = 'grabbing';
    } else if (box) {
      Object.assign(pointer, { kind: 'select', id: box.segment.id });
    } else if (gap && (!touch || doubleTap || y >= this.trackTop)) {
      Object.assign(pointer, { kind: 'create', start: time, end: time, min: gap.start, max: gap.end });
    } else if (touch && this.zoom > 1) {
      pointer.kind = 'pan';
    } else {
      pointer.kind = 'seek';
    }
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(event.pointerId);
    this.pointer = pointer;
  }

  movePointer(event) {
    const { x, y } = this.position(event);
    const pointer = this.pointer;
    if (!pointer) {
      this.canvas.style.cursor = this.cursorAt(x, y);
      return;
    }
    if (event.pointerId !== pointer.pointerId) return;
    pointer.moved ||= Math.abs(x - pointer.x) > pointer.threshold;
    if (!pointer.moved) return;
    let time = this.timeAt(x);
    if (pointer.kind === 'pan') {
      this.scroll.scrollLeft = pointer.scrollLeft - (x - pointer.x);
      this.invalidate();
    } else if (pointer.kind === 'seek') {
      this.seek(time);
    } else if (pointer.kind === 'create' || pointer.kind === 'resize' || pointer.kind === 'move') {
      const scrollLeft = this.scroll.scrollLeft;
      if (x <= 8 && this.timeAt(0) > pointer.min) {
        this.scroll.scrollLeft = Math.max(scrollLeft - 22, pointer.min * this.scale);
      } else if (x >= this.width - 8 && this.timeAt(this.width) < pointer.max) {
        this.scroll.scrollLeft = Math.min(scrollLeft + 22, pointer.max * this.scale - this.width);
      }
      if (this.scroll.scrollLeft !== scrollLeft) {
        time = this.timeAt(x);
      }
      this.updateDragRange(pointer, time);
      this.invalidate();
    }
  }

  updateDragRange(pointer, time) {
    if (pointer.kind === 'create') {
      const edge = clamp(time, pointer.min, pointer.max);
      pointer.start = Math.min(pointer.time, edge);
      pointer.end = Math.max(pointer.time, edge);
    } else if (pointer.kind === 'move') {
      const { start, end } = pointer.segment;
      const leftward = pointer.min - start;
      const rightward = pointer.max - end;
      const shift = clamp(time - pointer.time, leftward, rightward);
      // Pin the limiting endpoint exactly at contact so rounding cannot create an overlap.
      pointer.start = shift === leftward ? pointer.min : Math.max(pointer.min, start + shift);
      pointer.end = shift === rightward ? pointer.max : Math.min(pointer.max, end + shift);
    } else {
      pointer[pointer.edge] = clamp(pointer.initial + (time - pointer.time), pointer.min, pointer.max);
    }
  }

  restorePointerCapture(event) {
    const { pointerId, buttons } = event;
    if (this.pointer?.pointerId !== pointerId) return;
    // Capture loss from the previous release can arrive after the next press.
    if (buttons & 1) {
      try {
        if (!this.canvas.hasPointerCapture(pointerId)) this.canvas.setPointerCapture(pointerId);
        if (this.canvas.hasPointerCapture(pointerId)) return;
      } catch {
        // The browser has already ended this pointer.
      }
    }
    this.endPointer(event, true);
  }

  endPointer(event, canceled = false) {
    const pointer = this.pointer;
    if (!pointer || event.pointerId !== pointer.pointerId) return;
    this.pointer = null;
    const { x, y } = this.position(event);
    if (!canceled) {
      pointer.moved ||= Math.abs(x - pointer.x) > pointer.threshold;
      const tapped = !pointer.moved && Math.abs(y - pointer.y) <= pointer.threshold;
      if (pointer.touchGap && tapped) {
        this.lastTouchTap = { x, y, time: event.timeStamp };
      }
      if (pointer.kind === 'select') {
        if (this.onMove && tapped) this.regionClicked(pointer.id, pointer.pointerType, event.timeStamp);
        else this.onSelect?.(pointer.id, { jump: true, revealRow: true });
      } else if (pointer.kind === 'move') {
        if (tapped) this.armedMove = { id: pointer.id, pointerType: pointer.pointerType };
        if (pointer.moved) {
          this.updateDragRange(pointer, this.timeAt(x));
          if (pointer.start !== pointer.segment.start || pointer.end !== pointer.segment.end) {
            this.onMove(pointer.id, pointer.start, pointer.end);
          }
        }
      } else if (pointer.kind === 'resize' && pointer.moved) {
        this.updateDragRange(pointer, this.timeAt(x));
        if (pointer[pointer.edge] !== pointer.initial) this.onResize(pointer.id, pointer.start, pointer.end);
      } else if (pointer.kind === 'create' && pointer.moved) {
        this.updateDragRange(pointer, this.timeAt(x));
        if (pointer.end - pointer.start + 1e-9 >= MIN_SEGMENT) this.onCreate(pointer.start, pointer.end);
      } else if (pointer.kind === 'seek' || (!pointer.moved && pointer.kind !== 'resize')) {
        this.seek(this.timeAt(x));
      }
    }
    this.canvas.style.cursor = this.cursorAt(x, y);
    this.invalidate();
  }

  seek(seconds) {
    this.setCurrentTime(seconds);
    this.onSeek?.(this.cursor);
  }

  keySeek(event) {
    if (event.key === 'Escape') {
      this.clearRegionGesture();
      return;
    }
    const current = this.currentTime();
    const change = event.shiftKey ? 5 : 1;
    const targets = { ArrowLeft: current - change, ArrowRight: current + change, Home: 0, End: this.duration || this.total };
    const target = targets[event.key];
    if (typeof target !== 'number') return;
    event.preventDefault();
    event.stopPropagation();
    this.seek(target);
    this.reveal(this.cursor);
  }

  wheelZoom(event) {
    if (!(event.ctrlKey || event.metaKey) || !this.onZoom) return;
    event.preventDefault();
    this.onZoom(this.zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2), this.position(event).x);
  }
}
