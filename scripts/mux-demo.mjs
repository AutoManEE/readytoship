#!/usr/bin/env node
// Combines the screen capture, the captions (SRT) and the voiceover into one MP4, fully offline with ffmpeg.
//
//   node scripts/mux-demo.mjs --video <capture.webm|mp4> --voice <voiceover.wav>
//                            --srt <captions.srt> [--out recordings/readytoship-demo.mp4] [--soft-subs]
//
// Captions are burned onto the picture (on-screen captions). --soft-subs also adds them as a subtitle track.
// If the capture is shorter than the voice track, the last frame is held; if longer, the video is kept and the audio is padded with silence.
// Nothing is uploaded anywhere.
import { existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const argv = process.argv.slice(2);
const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const video = val('--video');
const voice = val('--voice', '');
const srt = val('--srt', '');
const out = val('--out', 'recordings/readytoship-demo.mp4');
const soft = argv.includes('--soft-subs');

if (!video || argv.includes('--help')) {
  console.log('Usage: node scripts/mux-demo.mjs --video <capture.webm|mp4> --voice <voiceover.wav> --srt <captions.srt> [--out recordings/readytoship-demo.mp4] [--soft-subs]');
  process.exit(argv.includes('--help') ? 0 : 2);
}
for (const [name, f] of [['video', video], ['voice', voice], ['captions', srt]]) {
  if (!existsSync(f)) { console.error('Missing ' + name + ': ' + f); process.exit(2); }
}
if (spawnSync('ffmpeg', ['-version']).status !== 0) { console.error('ffmpeg is not installed.'); process.exit(2); }

const dur = (f) => Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim());
const vDur = dur(video); const aDur = dur(voice);
console.log('Video ' + vDur.toFixed(2) + 's, voice ' + aDur.toFixed(2) + 's');
if (aDur >= 300) { console.error('The voice track is ' + aDur.toFixed(1) + 's; the video must stay under 5:00.'); process.exit(1); }

mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
const esc = (p) => path.resolve(p).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
const style = "FontName=DejaVu Sans,FontSize=22,PrimaryColour=&H00FFFFFF,OutlineColour=&H00101010,BorderStyle=3,Outline=2,Shadow=0,MarginV=40";
const pad = Math.max(0, aDur - vDur);
const vf = (pad > 0.05 ? 'tpad=stop_mode=clone:stop_duration=' + pad.toFixed(3) + ',' : '') + "subtitles='" + esc(srt) + "':force_style='" + style + "',fps=30,format=yuv420p";
const total = Math.max(vDur, aDur);

const args = ['-y', '-v', 'error', '-i', video, '-i', voice];
if (soft) args.push('-i', srt);
args.push('-filter_complex', '[0:v]' + vf + '[v]', '-map', '[v]', '-map', '1:a');
if (soft) args.push('-map', '2:s', '-c:s', 'mov_text');
args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-af', 'apad', '-t', total.toFixed(3), '-movflags', '+faststart', out);
const r = spawnSync('ffmpeg', args, { encoding: 'utf8' });
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
console.log('Wrote ' + out + ' (' + dur(out).toFixed(2) + 's). Review it before anything is published.');
