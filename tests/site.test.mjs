import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { HANDS, OVERALL_METRICS, DURATION_METRICS, activeActions, clampTime, actionGeometry, formatTime, validateSample } from "../site/logic.js";

const root = fileURLToPath(new URL("../site/", import.meta.url));
const sample = JSON.parse(await readFile(join(root, "data/sample.json")));
const paper = JSON.parse(await readFile(join(root, "data/paper.json")));
const html = await readFile(join(root, "index.html"), "utf8");

test("source annotations are valid, uniquely identified, and represented on all three tracks", () => {
  validateSample(sample);
  assert.equal(sample.actions.length, 11);
  assert.equal(sample.duration, 10.14);
  assert.deepEqual([...new Set(sample.actions.map(a => a.hand))], HANDS);
});
test("0.28-second action uses exact, half-open source boundaries", () => {
  const action = sample.actions.find(a => a.id === "l_3");
  assert.equal(action.start, 5.98);
  assert.equal(action.end, 6.26);
  assert.equal(Number((action.end-action.start).toFixed(2)), .28);
  assert(activeActions(sample.actions, 5.98).includes(action));
  assert(activeActions(sample.actions, 6.1).includes(action));
  assert(!activeActions(sample.actions, 6.26).includes(action));
  assert.equal(activeActions(sample.actions, 10.14).length, 0);
});
test("presets select the intended actions and gaps never borrow neighboring annotations", () => {
  assert.deepEqual(activeActions(sample.actions, 2.5).map(a => a.id), ["l_1", "r_2"]);
  assert.deepEqual(activeActions(sample.actions, 4.5).map(a => a.id), ["l_2", "r_2", "bh_1"]);
  assert.deepEqual(activeActions(sample.actions, 6.1).map(a => a.id), ["l_3", "r_3"]);
  assert(!activeActions(sample.actions, 3.8).some(a => a.hand === "left"));
});
test("time and timeline geometry remain inside clip bounds", () => {
  assert.equal(clampTime(NaN, 10.14), 0);
  assert.equal(clampTime(-5, 10.14), 0);
  assert.equal(clampTime(20, 10.14), 10.14);
  assert.equal(formatTime(4.5), "04.50");
  for (const action of sample.actions) {
    const geometry = actionGeometry(action, sample.duration);
    assert(geometry.left >= 0 && geometry.width > 0);
    assert(geometry.left + geometry.width <= 100 + 1e-8);
  }
});
test("duration results contain all 120 original score cells", () => {
  assert.equal(paper.duration.length, 24);
  for (const metric of DURATION_METRICS) assert.equal(paper.duration.filter(r => r.metric === metric).length, 6);
  for (const row of paper.duration) {
    assert.equal(row.values.length, 5);
    row.values.forEach(score => assert(score >= 0 && score <= 100));
  }
  assert.deepEqual(paper.duration.find(r => r.model === "EgoAction (Qwen3-VL-4B)" && r.metric === "m_tIoU").values, [18.4, 26.1, 30.3, 40.4, 56.1]);
  assert.deepEqual(paper.duration.find(r => r.model === "EgoAction (LLaVA-OV2-8B)" && r.metric === "m_tIoU").values, [20.3, 33.5, 40.3, 48.9, 59.3]);
});
test("the overall table contains 23 baselines, two EgoAction models and one human reference", () => {
  assert.equal(paper.schemaVersion, 2);
  assert.equal(paper.overall.length, 26);
  assert.equal(new Set(paper.overall.map(r => r.model)).size, 26);
  assert.equal(paper.overall.filter(r => r.ours).length, 2);
  assert.equal(paper.overall.filter(r => r.reference).length, 1);
  assert.equal(paper.overall.filter(r => !r.ours && !r.reference).length, 23);
  assert(html.includes("23 baseline models and systems, two EgoAction models, and a human reference."));
  assert(html.includes("26 rows and 10 metrics."));
  assert.equal(new Set(paper.overall.map(r => r.group)).size, 6);
  for (const row of paper.overall) {
    assert.deepEqual(Object.keys(row.scores), OVERALL_METRICS);
    for (const metric of OVERALL_METRICS) assert(Number.isFinite(row.scores[metric]) && row.scores[metric] >= 0 && row.scores[metric] <= 100);
    assert(Math.abs(row.scores.EgoActionScore - (row.scores.Temporal + row.scores.Semantic) / 2) <= 0.100001);
    assert(Math.abs(row.scores.Temporal - (row.scores.m_tIoU + row.scores.F1) / 2) <= 0.100001);
    if (row.ours) assert.equal(row.displayName, row.model);
  }
  assert.deepEqual(Object.values(paper.overall.find(r => r.model === "EgoAction (Qwen3-VL-4B)").scores), [41.8, 26.6, 45.9, 36.3, 63.4, 41.5, 47.6, 58.2, 36.8, 47.4]);
  assert.deepEqual(Object.values(paper.overall.find(r => r.model === "EgoAction (LLaVA-OV2-8B)").scores), [47.9, 32.3, 57.0, 44.6, 67.0, 46.2, 51.7, 63.0, 39.6, 51.2]);
  const flora = paper.overall.find(r => r.model === "Flora");
  assert.equal(flora.group, "Open-source egocentric video understanding models");
  assert.deepEqual(Object.values(flora.scores), [37.8, 18.6, 46.9, 32.8, 51.2, 41.4, 37.3, 59.0, 41.3, 42.9]);
});
test("proprietary models descend by EgoActionScore and Flora leads the next group", () => {
  const proprietary = paper.overall.filter(row => row.group === "Proprietary models");
  assert.deepEqual(proprietary.map(row => [row.displayName, row.scores.EgoActionScore]), [
    ["GPT-6.3 Astra", 65.7], ["GPT-6 Astra", 59.6], ["Gemini 4 Carbon", 57.0],
    ["GPT-5.6 Sol", 49.8], ["Qwen4-Max", 45.1], ["Gemini 3.1 Pro Preview", 34.8],
  ]);
  const scoresFor = model => Object.values(proprietary.find(row => row.model === model).scores);
  assert.deepEqual(scoresFor("GPT-6.3 Astra"), [65.7, 48.0, 72.3, 60.1, 80.8, 69.2, 66.0, 72.4, 69.1, 71.3]);
  assert.deepEqual(scoresFor("Gemini 4 Carbon"), [57.0, 37.6, 65.8, 51.7, 72.4, 58.2, 62.0, 79.0, 56.9, 62.4]);
  assert.deepEqual(scoresFor("Qwen4-Max"), [45.1, 24.6, 49.2, 36.9, 64.6, 48.1, 54.0, 72.9, 46.5, 53.4]);
  assert.match(paper.source.note, /GPT-6\.3 Astra.*41,118.*41,132/);
  assert.deepEqual(paper.overall.slice(0, 8).map(row => row.model), [
    "Human Expert", "GPT-6.3 Astra", "GPT-6 Astra", "Gemini 4 Carbon", "GPT-5.6 Sol", "Qwen4-Max", "Gemini 3.1 Pro Preview", "Flora",
  ]);
});
test("HTML has unique IDs, valid local anchors, no fake hrefs, and source abstract", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g)) assert(ids.includes(anchor), anchor);
  assert(!html.includes('href="javascript:'));
  assert(html.includes("Learning from human data offers a scalable path"));
});
test("author names link to their homepages in paper order with the correct affiliations", () => {
  const byline = html.match(/<p class="authors">(.*?)<\/p>/s)[1];
  const links = [...byline.matchAll(/<a ([^>]+)>([^<]+)<\/a><sup>(\d+)<\/sup>/g)];
  assert.deepEqual(links.map(([, attrs, name, affiliation]) => {
    assert.match(attrs, /target="_blank"/);
    assert.match(attrs, /rel="[^"]*\bnoopener\b[^"]*"/);
    return [name, attrs.match(/href="([^"]+)"/)[1], affiliation];
  }), [
    ["Yujiao Shen", "https://yujiaoshen.github.io/", "1"],
    ["Jiahe Song", "https://jiahe-song.webflow.io/", "2"],
    ["Haitian Li", "https://lihaitian.com/", "1"],
    ["Jingkang Yang", "https://jingkangyang.com/", "1"],
    ["Ziwei Liu", "https://liuziwei7.github.io/", "1"],
  ]);
});
test("site is self-contained and contains no manuscript source or reference papers", async () => {
  const files = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else files.push(path);
    }
  }
  await walk(root);
  for (const file of files) {
    assert(!/\.(tex|pdf|pptx|env)$/.test(file), file);
    assert(!file.includes("ref_papers"));
  }
  for (const [, resource] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    if (/^https?:/.test(resource)) continue;
    assert((await stat(join(root, resource.split("?")[0]))).isFile(), resource);
  }
  const css = await readFile(join(root, "styles.css"), "utf8");
  assert(css.includes("prefers-reduced-motion"));
  assert(css.includes("focus-visible"));
  assert((await stat(join(root, "assets/pumpkin.mp4"))).size < 10_000_000);
});

test("only the header uses the square mark, the hero and footer keep the paper wordmark", async () => {
  assert.match(html, /<header class="site-header">\s*<a class="brand"[^>]*><img src="assets\/action-mark\.png"/);
  assert.match(html, /<h1 id="page-title"><img src="assets\/egoactionbench-logo\.webp"/);
  assert.match(html, /<footer class="wrap"><a class="brand"[^>]*><img src="assets\/egoactionbench-logo\.webp"/);
  const mark = await readFile(join(root, "assets/action-mark.png"));
  assert.equal(mark.readUInt32BE(16), mark.readUInt32BE(20));
  assert.equal(mark[25], 6, "PNG with an alpha channel");
  assert.match(html, /href="assets\/favicon\.png"/);
  assert(!/\beyebrow\b|A CLOSER LOOK AT HUMAN ACTION|A REAL MOMENT, ANNOTATED/.test(html));
  const heroVideo = html.match(/<video id="hero-video"[^>]*>/)?.[0];
  assert(heroVideo);
  assert(!heroVideo.includes("autoplay")); // Motion preference is checked in JS first.
  assert(heroVideo.includes("muted") && heroVideo.includes("playsinline"));
  assert(heroVideo.includes('src="assets/egoaction-film.mp4?v=20261102-v9-clean-opening"'));
  assert(heroVideo.includes('poster="assets/pumpkin-captioned-poster.webp"'));
  assert.match(html, /class="hero-expand" href="assets\/egoaction-film\.mp4\?v=20261102-v9-clean-opening"/);
  assert(!/data-hero-hand|id="hero-time"|id="hero-progress"/.test(html));
  assert.match(html, /id="hero-motion-toggle"/);
});

test("hero highlights only action, hand, and frame in the existing violet", async () => {
  const statement = html.match(/<p class="hero-statement">(.*?)<\/p>/s)?.[1];
  assert.equal(statement, 'Every <span class="hero-keyword">action</span>.<br>Every <span class="hero-keyword">hand</span>.<br>Every <span class="hero-keyword">frame</span>.');
  const css = await readFile(join(root, "styles.css"), "utf8");
  assert.match(css, /\.hero-statement\s*\{[^}]*color:\s*var\(--ink\)/);
  assert.match(css, /\.hero-keyword\s*\{[^}]*color:\s*var\(--both\)/);
  assert(!/\.hero-statement (?:br|> span)/.test(css));
});

test("analytical viewer retains verbatim source captions in light cards without source or prediction badges", async () => {
  assert(!/EPIC-KITCHENS|Human.refined ground truth|(?:Not|Our) model predictions/i.test(html));
  for (const hand of HANDS) {
    const expected = activeActions(sample.actions, 4.5).find(a => a.hand === hand).caption;
    const viewer = html.match(new RegExp(`id="current-${hand}"[^>]*><span[^>]*>[^<]+</span><p>([^<]+)</p>`));
    assert.equal(viewer?.[1], expected);
  }
  const presetCaptions = [...html.matchAll(/data-caption-id="([^"]+)">([^<]+)</g)];
  assert.equal(presetCaptions.length, 4);
  for (const [, id, caption] of presetCaptions) {
    assert.equal(caption, sample.actions.find(a => a.id === id)?.caption, id);
  }
  for (const module of ["app.js", "motion.js"]) {
    const source = await readFile(join(root, module), "utf8");
    assert(!source.includes(".shortLabel"), module);
  }
  const css = await readFile(join(root, "styles.css"), "utf8");
  for (const selector of [".hero-film", ".video-panel", ".action-panel"]) {
    const rule = css.split(`${selector} {`)[1]?.split("}")[0];
    assert.match(rule, /background: #fff;/);
  }
  for (const selector of [".current-action"]) {
    const rule = css.split(`${selector} {`)[1]?.split("}")[0];
    assert.match(rule, /border: 1px solid var\(--caption-border\)/);
    assert(!rule.includes("border-left"));
  }
});

test("benchmark overview and results copy omit model-training stages", () => {
  assert(!html.includes('class="stats"'));
  assert(!html.includes("<span>Video episodes</span>"));
  assert(!html.includes("<span>Evaluated VLMs</span>"));
  const abstract = html.match(/<!-- ABSTRACT_START -->(.*?)<!-- ABSTRACT_END -->/s)?.[1];
  assert.equal(abstract, paper.overview);
  assert(!/\bSFT\b|\bGRPO\b|supervised fine.tuning|reinforcement learning/i.test(html));
  assert(!html.includes('id="show-all"'));
  assert(html.includes('scope="colgroup" colspan="3"'));
  assert(html.includes('scope="colgroup" colspan="6"'));
});

test("the third preset opens the quarter-speed replay with exactly the annotated frames", async () => {
  const action = sample.actions.find(a => a.id === "l_3");
  const start = Math.round(action.start * sample.sourceFps);
  const end = Math.round(action.end * sample.sourceFps);
  assert.match(html, /data-moment="6\.1"[^>]+aria-controls="action-replay"/);
  assert.match(html, /<dialog id="action-replay"/);
  assert(html.includes(`<h2 id="replay-title">${action.caption}</h2>`));
  assert(html.includes(`<span>${end - start} frames</span>`));
  const files = await readdir(join(root, "assets/frames"));
  assert.deepEqual(files.sort(), Array.from({ length: end - start }, (_, i) => `${start + i}.jpg`));
});

test("media allowlist and hashes match the reproducible local assets", async () => {
  const manifest = JSON.parse(await readFile(new URL("../media-manifest.json", import.meta.url)));
  const assets = (await readdir(join(root, "assets"))).sort();
  const originals = ["egoaction-film.mp4", "egoactionbench-logo.webp", "favicon.png", "pumpkin-captioned-poster.webp", "pumpkin-poster.webp", "pumpkin.mp4", "teaser.webp"];
  assert.deepEqual(assets, [...originals, "action-mark.png", "frames"].sort());
  assert.deepEqual(Object.keys(manifest.outputs).sort(), originals);
  for (const name of originals) {
    const buffer = await readFile(join(root, "assets", name));
    assert.equal(buffer.length, manifest.outputs[name].bytes, name);
    assert.equal(createHash("sha256").update(buffer).digest("hex"), manifest.outputs[name].sha256, name);
  }
});

test("homepage film declares the duration the preview checks against and stays small", async () => {
  const manifest = JSON.parse(await readFile(new URL("../media-manifest.json", import.meta.url)));
  const heroVideo = html.match(/<video id="hero-video"[^>]*>/)?.[0];
  assert.equal(Number(heroVideo.match(/data-duration="([^"]+)"/)?.[1]), manifest.heroVideo.duration);
  assert.equal(manifest.heroVideo.asset, "egoaction-film.mp4");
  assert.equal(manifest.heroVideo.audio, "none");
  assert.equal(manifest.heroVideo.frames, Math.round(manifest.heroVideo.duration * manifest.heroVideo.fps));
  assert((await stat(join(root, "assets/egoaction-film.mp4"))).size < 15_000_000);
  const motion = await readFile(join(root, "motion.js"), "utf8");
  assert(motion.includes("video.dataset.duration"));
  assert(!motion.includes("sample.duration"));
});
