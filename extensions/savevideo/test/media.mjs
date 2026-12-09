// Media pipeline tests in Node (no browser): generates HLS (MPEG-TS, fMP4 with separate audio,
// AES-128, packed audio, subtitles), DASH and a live stream with ffmpeg, runs lib/engine.js on
// them over a local HTTP server, and checks every output with ffprobe/ffmpeg (streams,
// duration, A/V sync, and a full decode without errors).
//
//   node test/media.mjs [--only=name] [--url=https://…/master.m3u8]   (--url: a live public stream)
import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { runJob, Stopper } from '../extension/lib/engine.js';
import { parseMaster, parseMedia } from '../extension/lib/hls.js';
import { parseMPD } from '../extension/lib/dash.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const gen = path.join(root, 'out', 'media-src');
const out = path.join(root, 'out', 'media');
const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice(7);
const extUrl = args.find(a => a.startsWith('--url='))?.slice(6);
fs.mkdirSync(out, { recursive: true });

const sh = (cmd, a) => execFileSync(cmd, a, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const ff = a => sh('ffmpeg', ['-v', 'error', '-y', ...a]);

// ---------------------------------------------------------------- fixtures
function generate() {
  if (fs.existsSync(path.join(gen, '.done'))) return;
  fs.rmSync(gen, { recursive: true, force: true });
  fs.mkdirSync(gen, { recursive: true });
  const g = p => path.join(gen, p);
  // 20 s of 640x360 30 fps H.264 (High, B-frames) + 48 kHz stereo AAC, with a beep every second
  // (so A/V sync can be checked) and a 1080p variant.
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'aevalsrc=if(lt(mod(t\\,1)\\,0.1)\\,sin(2*PI*880*t)\\,0):s=48000:c=stereo', '-t', '20',
    '-c:v', 'libx264', '-profile:v', 'high', '-bf', '2', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-b:a', '128k', g('src.mp4')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '20',
    '-c:v', 'libx264', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', g('src720.mp4')]);
  const hls = (dir, input, extra) => { fs.mkdirSync(g(dir), { recursive: true }); ff(['-i', g(input), ...extra]); };
  // 1. MPEG-TS, muxed A/V, with a master playlist (2 variants)
  hls('ts', 'src.mp4', ['-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_segment_filename', g('ts/lo_%03d.ts'), g('ts/lo.m3u8')]);
  ff(['-i', g('src720.mp4'), '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_segment_filename', g('ts/hi_%03d.ts'), g('ts/hi.m3u8')]);
  fs.writeFileSync(g('ts/master.m3u8'), '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.64001e,mp4a.40.2"\nlo.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"\nhi.m3u8\n');
  // 2. fMP4 with separate audio rendition + WebVTT subtitles
  hls('fmp4', 'src.mp4', ['-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_segment_type', 'fmp4',
    '-var_stream_map', 'v:0,agroup:aud a:0,agroup:aud,default:yes,language:eng,name:English', '-master_pl_name', 'master.m3u8',
    '-hls_segment_filename', g('fmp4/%v_%03d.m4s'), '-hls_fmp4_init_filename', 'init.mp4', g('fmp4/%v.m3u8')]);
  const cues = Array.from({ length: 10 }, (_, i) => `${fmtT(i * 2)} --> ${fmtT(i * 2 + 1.5)}\nLine ${i + 1}`).join('\n\n');
  fs.writeFileSync(g('fmp4/sub_0.vtt'), `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n${cues.split('\n\n').slice(0, 5).join('\n\n')}\n`);
  fs.writeFileSync(g('fmp4/sub_1.vtt'), `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n${cues.split('\n\n').slice(4).join('\n\n')}\n`);
  fs.writeFileSync(g('fmp4/subs.m3u8'), '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:10,\nsub_0.vtt\n#EXTINF:10,\nsub_1.vtt\n#EXT-X-ENDLIST\n');
  let master = fs.readFileSync(g('fmp4/master.m3u8'), 'utf8');
  master = master.replace('#EXT-X-STREAM-INF:', '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="subs.m3u8"\n#EXT-X-STREAM-INF:SUBTITLES="subs",');
  fs.writeFileSync(g('fmp4/master.m3u8'), master);
  // 3. AES-128 encrypted TS
  fs.mkdirSync(g('aes'), { recursive: true });
  fs.writeFileSync(g('aes/key.bin'), Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex'));
  fs.writeFileSync(g('aes/keyinfo'), `key.bin\n${g('aes/key.bin')}\n`);
  ff(['-i', g('src.mp4'), '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_key_info_file', g('aes/keyinfo'), '-hls_segment_filename', g('aes/s%03d.ts'), g('aes/index.m3u8')]);
  // 4. Video-only TS + a separate audio rendition as "packed audio" (raw ADTS segments, each
  //    starting with an ID3 tag carrying its 90 kHz timestamp), cut from one ffmpeg run so the
  //    renditions share a clock.
  fs.mkdirSync(g('packed'), { recursive: true });
  ff(['-i', g('src.mp4'), '-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod',
    '-var_stream_map', 'v:0,agroup:a a:0,agroup:a', '-master_pl_name', 'master.m3u8', '-hls_segment_filename', g('packed/%v_%03d.ts'), g('packed/%v.m3u8')]);
  let apl = fs.readFileSync(g('packed/1.m3u8'), 'utf8');
  for (const seg of apl.match(/^1_\d+\.ts$/gm)) {
    const start = parseFloat(sh('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=start_time', '-of', 'csv=p=0', g(`packed/${seg}`)]).trim().split('\n')[0]);
    const adts = execFileSync('ffmpeg', ['-v', 'error', '-i', g(`packed/${seg}`), '-c', 'copy', '-f', 'adts', '-']);
    const owner = Buffer.from('com.apple.streaming.transportStreamTimestamp\0');
    const ts = BigInt(Math.round(start * 90000));
    const tsb = Buffer.alloc(8); tsb.writeBigUInt64BE(ts);
    const frame = Buffer.concat([Buffer.from('PRIV'), Buffer.from([0, 0, 0, owner.length + 8, 0, 0]), owner, tsb]);
    const syncsafe = n => Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]);
    const id3 = Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0]), syncsafe(frame.length), frame]);
    fs.writeFileSync(g(`packed/${seg.replace('.ts', '.aac')}`), Buffer.concat([id3, adts]));
  }
  fs.writeFileSync(g('packed/1.m3u8'), apl.replace(/^(1_\d+)\.ts$/gm, '$1.aac'));
  // 5. DASH (SegmentTemplate + SegmentTimeline)
  hls('dash', 'src.mp4', ['-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'dash', '-seg_duration', '4', '-use_template', '1', '-use_timeline', '1', g('dash/manifest.mpd')]);
  // 6. DASH $Number$ without timeline
  hls('dashnum', 'src.mp4', ['-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'dash', '-seg_duration', '4', '-use_template', '1', '-use_timeline', '0', g('dashnum/manifest.mpd')]);
  // 7. Single-file DASH (SegmentBase / onDemand profile)
  hls('dashsingle', 'src.mp4', ['-map', '0:v', '-map', '0:a', '-c', 'copy', '-f', 'dash', '-single_file', '1', '-seg_duration', '4', g('dashsingle/manifest.mpd')]);
  // 8. HEVC in TS (not remuxable here → original .ts is kept)
  try { hls('hevc', 'src.mp4', ['-c:v', 'libx265', '-x265-params', 'log-level=error', '-t', '6', '-c:a', 'copy', '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename', g('hevc/s%03d.ts'), g('hevc/index.m3u8')]); } catch { }
  // 9. A long TS stream (B-frames, 2 minutes) at 2 Mbit/s, to check sync at the end
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'aevalsrc=if(lt(mod(t\\,1)\\,0.1)\\,sin(2*PI*660*t)\\,0):s=44100:c=stereo', '-t', '120',
    '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '3', '-g', '90', '-b:v', '2M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', g('long.mp4')]);
  hls('long', 'long.mp4', ['-c', 'copy', '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', '-hls_segment_filename', g('long/s%03d.ts'), g('long/index.m3u8')]);
  fs.writeFileSync(path.join(gen, '.done'), '');
}
function fmtT(t) { const s = Math.floor(t), ms = Math.round((t - s) * 1000); return `00:00:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`; }

// ---------------------------------------------------------------- server (with a simulated live stream)
const liveStart = Date.now();
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/live/index.m3u8') {
    // Live window of 3 segments from the long stream, advancing one segment every 2 s; ends after 12.
    const ts = fs.readFileSync(path.join(gen, 'long/index.m3u8'), 'utf8').split('\n');
    const segs = []; for (let i = 0; i < ts.length; i++) if (ts[i].startsWith('#EXTINF')) segs.push([ts[i], ts[i + 1]]);
    const head = Math.min(segs.length, 3 + Math.floor((Date.now() - liveStart) / 2000));
    const from = Math.max(0, head - 3);
    const body = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:6', `#EXT-X-MEDIA-SEQUENCE:${from}`,
      ...segs.slice(from, head).flatMap(([a, b]) => [a, `../long/${b}`]), ...(head >= 12 ? ['#EXT-X-ENDLIST'] : [])].join('\n');
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' }); return res.end(body);
  }
  if (u.pathname.startsWith('/slow/')) { // the long stream, served slowly (for stopping mid-way)
    req.url = req.url.replace('/slow/', '/long/');
    return setTimeout(() => server.emit('request', req, res), 60);
  }
  const f = path.join(gen, decodeURIComponent(u.pathname));
  if (!f.startsWith(gen) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(f).size;
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (m) {
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : size - 1;
    res.writeHead(206, { 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 });
    return fs.createReadStream(f, { start: a, end: b }).pipe(res);
  }
  res.writeHead(200, { 'content-length': size });
  fs.createReadStream(f).pipe(res);
});

// The same fetch the extension uses (lib/net.js), minus the browser-only bits.
const { fetchBytes } = await import('../extension/lib/net.js');

function probe(file) {
  const j = JSON.parse(sh('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  let decodeErrors = '';
  try { decodeErrors = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString(); }
  catch (e) { decodeErrors = String(e.stderr || e); }
  return {
    duration: Number(j.format.duration), video: v && `${v.codec_name} ${v.width}x${v.height}`, audio: a && `${a.codec_name} ${a.sample_rate}`,
    vStart: v ? Number(v.start_time) : null, aStart: a ? Number(a.start_time) : null,
    vDur: v ? Number(v.duration) : null, aDur: a ? Number(a.duration) : null, decodeErrors: decodeErrors.trim().split('\n').filter(Boolean).length,
  };
}

const results = [];
async function run(name, job, expect) {
  if (only && !name.includes(only)) return;
  const saved = [];
  const t0 = Date.now();
  const stopper = new Stopper();
  if (expect.stopAfter) setTimeout(() => stopper.stop('keep'), expect.stopAfter);
  let err = null, res = null;
  try {
    res = await runJob({ concurrency: 6, convert: true, filename: name, select: {}, ...job }, {
      fetch: fetchBytes, stopper,
      save: async (blob, filename) => { const p = path.join(out, filename); fs.writeFileSync(p, Buffer.from(await blob.arrayBuffer())); saved.push(p); return { name: filename, size: blob.size }; },
      progress: () => {},
    });
  } catch (e) { err = e; }
  const r = { name, ms: Date.now() - t0, files: saved.map(f => path.basename(f)), error: err && String(err.message || err) };
  const problems = [];
  if (expect.error) { if (!err || !new RegExp(expect.error).test(err.message)) problems.push(`expected error ${expect.error}, got ${err?.message}`); }
  else if (err) problems.push(`error: ${err.stack || err}`);
  for (const f of saved) {
    if (/\.(srt|vtt)$/.test(f)) {
      const txt = fs.readFileSync(f, 'utf8');
      r.subs = { cues: (txt.match(/-->/g) || []).length, first: txt.split('\n').slice(0, 4).join(' | ') };
      if (expect.cues && r.subs.cues !== expect.cues) problems.push(`cues ${r.subs.cues} != ${expect.cues}`);
      continue;
    }
    const p = probe(f);
    r[path.basename(f)] = p;
    if (expect.ext && !f.endsWith(expect.ext)) problems.push(`extension ${path.extname(f)} != ${expect.ext}`);
    if (expect.video && !p.video?.startsWith(expect.video)) problems.push(`video ${p.video} != ${expect.video}`);
    if (expect.audio === false && p.audio) problems.push(`unexpected audio ${p.audio}`);
    if (expect.audio && !p.audio?.startsWith(expect.audio)) problems.push(`audio ${p.audio} != ${expect.audio}`);
    if (expect.noVideo && p.video) problems.push(`unexpected video ${p.video}`);
    if (expect.duration && Math.abs(p.duration - expect.duration) > (expect.tol ?? 0.6)) problems.push(`duration ${p.duration} != ${expect.duration}`);
    if (expect.maxDuration && p.duration > expect.maxDuration) problems.push(`duration ${p.duration} > ${expect.maxDuration} (didn't stop)`);
    if (expect.minDuration && p.duration < expect.minDuration) problems.push(`duration ${p.duration} < ${expect.minDuration}`);
    if (p.decodeErrors) problems.push(`${p.decodeErrors} decode errors`);
    if (p.vStart != null && p.aStart != null && Math.abs(p.vStart - p.aStart) > 0.1) problems.push(`A/V start differ: v=${p.vStart} a=${p.aStart}`);
    if (expect.sync) {
      // The beep starts on every whole second of the source; check the first and last beeps line up.
      const off = beepOffset(f, p.vStart || 0);
      r.beepOffsetMs = off;
      if (off.some(o => Math.abs(o) > 25)) problems.push(`A/V sync off by ${off.join('/')} ms`);
    }
  }
  if (expect.files && saved.length !== expect.files) problems.push(`${saved.length} files != ${expect.files}`);
  r.ok = !problems.length; r.problems = problems;
  results.push(r);
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${name} (${r.ms} ms) ${problems.join('; ')}`);
}

// Audio onsets (beeps start at whole seconds of the source) relative to the presentation timeline.
function beepOffset(file, vStart) {
  const log = (() => { try { execFileSync('ffmpeg', ['-v', 'info', '-i', file, '-map', '0:a', '-af', 'silencedetect=n=-30dB:d=0.1', '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }); return ''; } catch (e) { return String(e.stderr); } })()
    || execFileSync('sh', ['-c', `ffmpeg -v info -i "${file}" -map 0:a -af silencedetect=n=-30dB:d=0.1 -f null - 2>&1`]).toString();
  const ends = [...log.matchAll(/silence_end: ([\d.]+)/g)].map(m => Number(m[1]));
  const onsets = ends.filter(t => t > 0.5 && t - Math.floor(t) < 0.2 || Math.ceil(t) - t < 0.2);
  if (!onsets.length) return [999];
  const pick = [onsets[0], onsets[onsets.length - 1]];
  return pick.map(t => Math.round((t - vStart - Math.round(t - vStart)) * 1000));
}

generate();
await new Promise(r => server.listen(0, r));
const B = `http://127.0.0.1:${server.address().port}`;

// Parsers
{
  const m = parseMaster(fs.readFileSync(path.join(gen, 'fmp4/master.m3u8'), 'utf8'), `${B}/fmp4/master.m3u8`);
  const d = parseMPD(fs.readFileSync(path.join(gen, 'dash/manifest.mpd'), 'utf8'), `${B}/dash/manifest.mpd`);
  const ok = m.variants.length === 1 && m.audios.length === 1 && m.subs.length === 1 && d.video.length === 1 && d.audio.length === 1 && d.video[0].periods[0].segments.length === 5;
  console.log(`${ok ? 'ok  ' : 'FAIL'} parsers`, ok ? '' : JSON.stringify({ m, d: { v: d.video.map(v => v.periods[0].segments.length), a: d.audio.length } }));
  results.push({ name: 'parsers', ok });
}

await run('hls-ts-master', { kind: 'hls', url: `${B}/ts/master.m3u8` }, { ext: '.mp4', video: 'h264 1280x720', audio: 'aac 48000', duration: 20 });
await run('hls-ts-lo', { kind: 'hls', url: `${B}/ts/master.m3u8`, select: { video: `${B}/ts/lo.m3u8` } }, { video: 'h264 640x360', audio: 'aac', duration: 20, sync: true });
await run('hls-ts-audio-only', { kind: 'hls', url: `${B}/ts/master.m3u8`, audioOnly: true, select: { video: `${B}/ts/lo.m3u8` } }, { ext: '.m4a', noVideo: true, audio: 'aac', duration: 20 });
await run('hls-ts-raw', { kind: 'hls', url: `${B}/ts/lo.m3u8`, convert: false, select: { video: `${B}/ts/lo.m3u8` } }, { ext: '.ts', video: 'h264', duration: 20 });
await run('hls-fmp4-separate-audio', { kind: 'hls', url: `${B}/fmp4/master.m3u8`, select: { video: `${B}/fmp4/0.m3u8`, audio: `${B}/fmp4/English.m3u8` } }, { video: 'h264 640x360', audio: 'aac', duration: 20, sync: true });
await run('hls-fmp4-with-subs', { kind: 'hls', url: `${B}/fmp4/master.m3u8`, withSubtitles: true, subtitleLang: 'en', select: { video: `${B}/fmp4/0.m3u8`, audio: `${B}/fmp4/English.m3u8`, subs: `${B}/fmp4/subs.m3u8` } }, { files: 2, cues: 10, duration: 20 });
await run('hls-subs-only-vtt', { kind: 'hls', url: `${B}/fmp4/master.m3u8`, subtitlesOnly: true, subtitleFormat: 'vtt', select: { subs: `${B}/fmp4/subs.m3u8` } }, { files: 1, cues: 10 });
await run('hls-fmp4-audio-only', { kind: 'hls', url: `${B}/fmp4/master.m3u8`, audioOnly: true, select: { audio: `${B}/fmp4/English.m3u8` } }, { ext: '.m4a', noVideo: true, audio: 'aac', duration: 20 });
await run('hls-aes128', { kind: 'hls', url: `${B}/aes/index.m3u8` }, { video: 'h264', audio: 'aac', duration: 20, sync: true });
await run('hls-packed-audio', { kind: 'hls', url: `${B}/packed/master.m3u8` }, { video: 'h264', audio: 'aac', duration: 20, sync: true });
await run('dash-timeline', { kind: 'dash', url: `${B}/dash/manifest.mpd` }, { video: 'h264 640x360', audio: 'aac', duration: 20, sync: true });
await run('dash-number', { kind: 'dash', url: `${B}/dashnum/manifest.mpd` }, { video: 'h264', audio: 'aac', duration: 20, sync: true });
await run('dash-single-file', { kind: 'dash', url: `${B}/dashsingle/manifest.mpd` }, { video: 'h264', audio: 'aac', duration: 20, sync: true });
await run('dash-audio-only', { kind: 'dash', url: `${B}/dash/manifest.mpd`, audioOnly: true }, { ext: '.m4a', noVideo: true, audio: 'aac', duration: 20 });
if (fs.existsSync(path.join(gen, 'hevc/index.m3u8'))) await run('hls-hevc-keeps-ts', { kind: 'hls', url: `${B}/hevc/index.m3u8` }, { ext: '.ts', video: 'hevc' });
await run('hls-long-sync', { kind: 'hls', url: `${B}/long/index.m3u8` }, { video: 'h264 1280x720', audio: 'aac 44100', duration: 120, sync: true });
await run('hls-stop-keep', { kind: 'hls', url: `${B}/slow/index.m3u8`, concurrency: 1 }, { stopAfter: 400, video: 'h264', audio: 'aac', minDuration: 5, maxDuration: 60 });
await run('hls-live-record', { kind: 'hls', url: `${B}/live/index.m3u8`, live: true }, { video: 'h264', audio: 'aac', minDuration: 12, tol: 99 });
await run('hls-404', { kind: 'hls', url: `${B}/nope/index.m3u8` }, { error: 'expired|stopped serving' });
if (extUrl) await run('external', { kind: /\.mpd/.test(extUrl) ? 'dash' : 'hls', url: extUrl, live: /live/.test(extUrl) }, { stopAfter: /live/.test(extUrl) ? 20000 : 0, minDuration: 1 });

fs.writeFileSync(path.join(root, 'out', 'media-results.json'), JSON.stringify(results, null, 2));
server.close();
const failed = results.filter(r => !r.ok);
console.log(`${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
