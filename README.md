# Verbatim

Verbatim pairs one recording with an editable transcript. Open **Open Verbatim.cmd** on Windows, or run `npm start` and visit `http://127.0.0.1:8080` in a browser. Node.js is required for the local launcher.

1. Choose **Import files** and select or drop an audio file and a TXT, SRT or VTT transcript. You can import them together or one at a time.
2. Drag across a gap in the waveform to add a segment. Click a speaker box to find its transcript row. Double-click the box, then drag it to move the whole segment, or drag its selected edge to resize it. On a touchscreen, tap the box, then press again and drag to move it. Dragging stops at the neighboring segment. The waveform stays visible as you scroll through the transcript.
3. Edit text or choose a speaker. Click a spot in the transcript to insert a tag there, or select unclear words to replace them, then choose **Tag**. Rename a speaker from the sidebar to update their label across the transcript. Use the row controls to delete a segment, split it at the text cursor, merge it with the next one, or add a one-second segment in the following gap. Split uses the playhead time when it is inside the segment. Otherwise, it estimates the time from the text cursor.
4. Fix any highlighted overlaps in the imported transcript, then choose **Export TXT** to download the edited transcript with its latest timestamps, speaker labels, and tags.

TXT import accepts lines such as these. Times may use seconds, `MM:SS`, or `HH:MM:SS` with optional fractions.

```text
[00:00:01.000 - 00:00:04.500] SP1: नमस्ते, कैसे हैं आप?
[00:00:04.500 - 00:00:08.250] SP2: मैं ठीक हूँ। (laughing)
```

Edits and imported audio are saved in the current browser profile. The workspace reports storage failures and can still export edits. Supported playback depends on the browser. Long WAV and compatible MP3 files can build waveforms without decoding the entire recording into memory at once. Other formats depend on browser decoding and available memory.
