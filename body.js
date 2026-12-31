// ══════════════════════════════════════════════════════════════════════════
//  BODY TRANSFORMATION TAB
//  Left: the 6-month plan, projected week by week from the Week 0 check-in.
//  Right: the weekly check-ins (photos and measurements).
//  Inputs: Diet tab food and workout logs, the weight log, and the body profile
//  and weekly check-ins entered on the Diet tab.
//  Stored in users/{uid}/summary_data: 'body' (profile, plan, check-ins, which
//  future images exist), 'bodyphoto_<date>_<pose>' and 'bodyfuture_<month>_<pose>'
//  (one compressed image each, so no document gets near Firestore's 1 MB limit).
// ══════════════════════════════════════════════════════════════════════════

const BODY_WEEKS     = 26;
const BODY_FAT_KCAL  = 9440; // energy in 1 kg of body fat
const BODY_LEAN_KCAL = 1816; // energy in 1 kg of lean tissue
const BODY_ACTIVITY  = { desk: 1.2, feet: 1.375, physical: 1.55 };
// Effort of each Diet tab workout type (MET); 1 MET is already in the daily burn
const BODY_MET = {
  fitGYM: 5, fitMMA: 8, fitMMABoxing: 8, fitMMAGrappling: 7, fitMMAWrestling: 7, fitMMAMuayThai: 8,
  fitWalk: 3.5, fitCycle: 7, fitCricket: 5, fitSwim: 7, fitOthers: 5,
};
// Workouts that count as strength training, which protects muscle in a deficit
const BODY_STRENGTH = new Set(['fitGYM', 'fitMMA', 'fitMMABoxing', 'fitMMAGrappling', 'fitMMAWrestling', 'fitMMAMuayThai']);
const BODY_POSES = ['front', 'side'];
const BODY_GRID  = 200; // rows of the stored body outline
// MediaPipe pose landmarks kept with each outline, and their place in that list
const BODY_LM = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const BL = { nose: 0, shL: 1, shR: 2, elL: 3, elR: 4, wrL: 5, wrR: 6, hipL: 7, hipR: 8, knL: 9, knR: 10, anL: 11, anR: 12 };
const BODY_MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const BODY_MP_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';

const bodyState = {
  data: null, docs: {}, imgs: {}, generic: {},
  view: { left: 'normal', right: 'normal' },
  pose: { left: 'front', right: 'front' },
  track: { left: 'plan' },
  weekly: [], pace: null, nowWk: 0, genBusy: false,
  plan: null, proj: null, ins: [], start: null, avg: null,
  raf: 0, token: { left: 0, right: 0 },
};

const $b = id => document.getElementById(id);

// ── Dates ──────────────────────────────────────────────────────────────────

function bodyAddDays(ds, n) {
  const [y, m, d] = ds.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function bodyDaysBetween(a, b) {
  const t = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(b) - t(a)) / 864e5);
}

function bodyShortDate(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── Storage ────────────────────────────────────────────────────────────────

function bodyRef(id = 'body') {
  return db.collection('users').doc(state.user.uid).collection('summary_data').doc(id);
}

async function bodyLoad(force) {
  if (bodyState.data && !force) return bodyState.data;
  const doc = await bodyRef().get();
  const d   = doc.exists ? doc.data() : {};
  bodyState.data = { profile: d.profile || null, plan: d.plan || null, checkins: d.checkins || {}, future: d.future || {}, advice: d.advice || {} };
  return bodyState.data;
}

// Sets data[key] or data[key][sub]; value undefined deletes it
async function bodySetField(key, sub, value) {
  const path = sub ? `${key}.${sub}` : key;
  const del  = value === undefined;
  try {
    await bodyRef().update({ [path]: del ? firebase.firestore.FieldValue.delete() : value });
  } catch (e) {
    if (e.code !== 'not-found' || del) throw e;
    await bodyRef().set(sub ? { [key]: { [sub]: value } } : { [key]: value }, { merge: true });
  }
  const data = bodyState.data;
  if (!sub) data[key] = value;
  else if (del) delete data[key][sub];
  else data[key][sub] = value;
}

async function bodyGetDoc(id) {
  if (id in bodyState.docs) return bodyState.docs[id];
  const doc = await bodyRef(id).get();
  return (bodyState.docs[id] = doc.exists ? doc.data() : null);
}

function bodyForget(id) {
  delete bodyState.docs[id];
  delete bodyState.imgs[id];
}

function bodyLoadImg(id, src) {
  if (!bodyState.imgs[id]) {
    const img = new Image();
    img.src = src;
    bodyState.imgs[id] = img.decode().then(() => img).catch(() => null);
  }
  return bodyState.imgs[id];
}

// ── Body maths ─────────────────────────────────────────────────────────────

// US Navy body-fat % from tape measurements (cm), about ±3%
function bodyNavyBF(c, prof) {
  const h = prof?.height, n = c.neck, w = c.waist;
  if (!(h > 0 && n > 0 && w > n)) return null;
  let bf;
  if (prof.sex === 'female') {
    if (!(c.hip > 0)) return null;
    bf = 495 / (1.29579 - 0.35004 * Math.log10(w + c.hip - n) + 0.221 * Math.log10(h)) - 450;
  } else {
    bf = 495 / (1.0324 - 0.19077 * Math.log10(w - n) + 0.15456 * Math.log10(h)) - 450;
  }
  return isFinite(bf) ? Math.min(60, Math.max(3, bf)) : null;
}

// The Navy formula turned round: the waist that gives a body-fat %, neck and height staying the same
function bodyNavyWaist(bf, c, prof) {
  const D = 495 / (bf + 450), h = Math.log10(prof.height);
  if (prof.sex === 'female') {
    const s = 10 ** ((1.29579 + 0.221 * h - D) / 0.35004);
    return (s + c.neck) * c.waist / (c.waist + c.hip);
  }
  return c.neck + 10 ** ((1.0324 + 0.15456 * h - D) / 0.19077);
}

// Average of the weight log over the 7 days up to a date (needs 3 entries), else the fallback
function bodyWeightAt(ds, fallback) {
  const e = state.weightEntries || {};
  const vals = [];
  for (let i = 0; i < 7; i++) { const v = e[bodyAddDays(ds, -i)]; if (v > 0) vals.push(v); }
  return vals.length >= 3 ? vals.reduce((a, b) => a + b, 0) / vals.length : fallback;
}

// Check-ins, oldest first, with weight, body-fat %, fat and lean kg worked out
function bodyCheckins() {
  const { profile, checkins } = bodyState.data;
  return Object.keys(checkins).sort().map(date => {
    const c      = checkins[date];
    const weight = bodyWeightAt(date, c.weight);
    const bf     = bodyNavyBF(c, profile);
    const fm     = bf == null ? null : weight * bf / 100;
    return { date, c, weight, bf, fm, lm: fm == null ? null : weight - fm };
  });
}

// Daily burn: base burn from lean mass (Katch-McArdle) times daily activity, plus exercise
function bodyTdee(lm, w, w0, prof, plan) {
  return (370 + 21.6 * lm) * (BODY_ACTIVITY[prof.activity] || 1.2) + plan.burn * w / w0;
}

// Week-by-week projection from the start check-in, keeping the planned daily deficit.
// speed scales the deficit, for the expected range (real life rarely hits the plan exactly).
// weekIn(i), when given, returns what was really eaten and burned in week i
// ({intake, burn, strength, proteinG}, any of them null): those replace the plan's numbers.
function bodyProject(start, prof, plan, speed = 1, weekIn = null) {
  let W = start.weight, FM = start.fm, LM = start.lm;
  const weeks = [];
  for (let i = 0; i <= BODY_WEEKS; i++) {
    const wi     = weekIn?.(i) || {};
    const burn   = wi.burn ?? plan.burn;
    const tdee   = bodyTdee(LM, W, start.weight, prof, { burn });
    const intake = wi.intake ?? Math.max(0, tdee - plan.deficit);
    weeks.push({ w: W, fm: FM, lm: LM, bf: FM / W * 100, tdee, intake });
    if (i === BODY_WEEKS) break;
    let bal = (intake - tdee) * 7;
    if (bal < 0) bal *= speed;
    // Share of the change that is lean tissue: less with more fat to lose (Forbes),
    // much less with enough protein and strength training
    const lift = (wi.strength ?? plan.strength) >= 2;
    const pro  = (wi.proteinG ?? intake * plan.protein / 100 / 4) / W >= 1.6;
    const p = bal < 0 ? 10.4 / (10.4 + FM) * (lift && pro ? 0.25 : lift || pro ? 0.6 : 1) : (lift ? 0.5 : 0.25);
    const dW = bal / (p * BODY_LEAN_KCAL + (1 - p) * BODY_FAT_KCAL);
    LM += p * dW;
    FM  = Math.max(W * 0.03, FM + (1 - p) * dW);
    W   = LM + FM;
  }
  return weeks;
}

function bodyPlanAt(wk) {
  const p = bodyState.proj.mid;
  const i = Math.min(BODY_WEEKS - 1, Math.max(0, Math.floor(wk))), f = Math.min(1, Math.max(0, wk - i));
  const a = p[i], b = p[i + 1], mix = k => a[k] + (b[k] - a[k]) * f;
  return { w: mix('w'), bf: mix('bf'), fm: mix('fm'), lm: mix('lm'), intake: mix('intake'), tdee: mix('tdee') };
}

function bodyWaistAt(bf) {
  const s = bodyState.start, prof = bodyState.data.profile;
  return s.c.waist + bodyNavyWaist(bf, s.c, prof) - bodyNavyWaist(s.bf, s.c, prof);
}

// Food, macros and workouts from the Diet tab between two dates (inclusive).
// Food counts only on days marked complete; burn and strength are per day since logging began.
async function bodyDietStats(from, to, kg) {
  const months = new Set();
  for (let ds = from; ds <= to; ds = bodyAddDays(ds, 1)) months.add(ds.slice(0, 7));
  const data = {};
  await Promise.all([...months].map(async m => { data[m] = await getRegMonthData(m); }));
  let foodDays = 0, kcal = 0, p = 0, c = 0, f = 0, burn = 0, sessions = 0, first = null;
  const strength = new Set();
  for (let ds = from; ds <= to; ds = bodyAddDays(ds, 1)) {
    const d = data[ds.slice(0, 7)]?.days?.[ds];
    if (!d) continue;
    const foods = d.foods || [], wos = d.workouts || [];
    if ((foods.length || wos.length) && !first) first = ds;
    if (foods.length && regFoodInGraph(d, ds)) {
      const t = dietCalcTotals(foods);
      if (t.kcal > 0) { foodDays++; kcal += t.kcal; p += t.protein; c += t.carbs; f += t.fat; }
    }
    for (const w of wos) {
      sessions++;
      burn += Math.max(0, (BODY_MET[w.sub] ?? 5) - 1) * kg * (w.mins || 0) / 60;
      if (BODY_STRENGTH.has(w.sub)) strength.add(ds);
    }
  }
  const days = first ? bodyDaysBetween(first, to) + 1 : 0;
  const mk = p * 4 + c * 4 + f * 9;
  return {
    foodDays, days, sessions,
    intake:   foodDays ? kcal / foodDays : null,
    proteinG: foodDays ? p / foodDays : null,
    protein:  mk ? p * 400 / mk : null,
    carbs:    mk ? c * 400 / mk : null,
    fat:      mk ? f * 900 / mk : null,
    burn:     days ? burn / days : null,
    strength: days ? strength.size * 7 / days : null,
  };
}

// The plan's starting values, from the last 4 weeks of Diet tab logs where there are enough
function bodyDefaultPlan(avg, start, prof) {
  const plan = { deficit: 500, burn: 250, protein: 30, carbs: 40, fat: 30, strength: 3 };
  if (!avg) return plan;
  if (avg.burn != null) plan.burn = Math.round(avg.burn / 10) * 10;
  if (avg.strength != null) plan.strength = Math.round(avg.strength);
  if (avg.foodDays >= 5) {
    plan.protein = Math.round(avg.protein);
    plan.fat     = Math.round(avg.fat);
    plan.carbs   = 100 - plan.protein - plan.fat;
    const tdee   = bodyTdee(start.lm, start.weight, start.weight, prof, plan);
    plan.deficit = Math.max(0, Math.round((tdee - avg.intake) / 50) * 50);
  }
  return plan;
}

// ── Body outline from a photo (MediaPipe, runs on the device) ──────────────

let bodyPoseModelP = null;
function bodyPoseModel() {
  if (!bodyPoseModelP) {
    bodyPoseModelP = (async () => {
      const vision = await import(`${BODY_MP}/vision_bundle.mjs`);
      const files  = await vision.FilesetResolver.forVisionTasks(`${BODY_MP}/wasm`);
      return vision.PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: BODY_MP_MODEL, delegate: 'CPU' },
        runningMode: 'IMAGE', numPoses: 1, outputSegmentationMasks: true,
      });
    })();
    bodyPoseModelP.catch(() => { bodyPoseModelP = null; }); // try again next time
  }
  return bodyPoseModelP;
}

// The body as runs of columns per row on a BODY_GRID-row grid, plus key landmarks.
// Rows are a string ("start,end,start,end;...") because Firestore can't store nested arrays.
async function bodyOutline(canvas) {
  const model = await bodyPoseModel();
  const res   = model.detect(canvas);
  const masks = res.segmentationMasks || [];
  try {
    const mask = masks[0], lm = res.landmarks?.[0];
    if (!mask || !lm) return null;
    const mw = mask.width, mh = mask.height, px = mask.getAsFloat32Array();
    const H = BODY_GRID, W = Math.round(H * mw / mh);
    const rows = [];
    let filled = 0;
    for (let y = 0; y < H; y++) {
      const sy = Math.min(mh - 1, Math.floor((y + 0.5) * mh / H));
      const runs = [];
      let start = -1;
      for (let x = 0; x <= W; x++) {
        const on = x < W && px[sy * mw + Math.min(mw - 1, Math.floor((x + 0.5) * mw / W))] > 0.5;
        if (on && start < 0) start = x;
        if (!on && start >= 0) { if (x - start >= 2) runs.push(start, x); start = -1; }
      }
      if (runs.length) filled++;
      rows.push(runs.join(','));
    }
    if (filled < H * 0.3) return null; // too little of a body found
    return { w: W, h: H, rows: rows.join(';'), lm: BODY_LM.flatMap(i => [+lm[i].x.toFixed(3), +lm[i].y.toFixed(3)]) };
  } finally {
    masks.forEach(m => m.close());
  }
}

function bodySilDecode(sil) {
  if (!sil._rows) sil._rows = sil.rows.split(';').map(r => r ? r.split(',').map(Number) : []);
  return sil;
}

// A standard outline from the measurements, for a check-in without a usable photo
function bodyGenericSil(pose, c, prof) {
  const front = pose === 'front';
  const H = BODY_GRID, W = 120, cx = W / 2, top = 6, len = 188;
  const perCm   = len / prof.height;
  const waistHW = c.waist * (front ? 0.183 : 0.135) * perCm;
  const hipHW   = (c.hip || c.waist * 1.02) * (front ? 0.17 : 0.13) * perCm;
  const chestHW = (c.chest || c.waist * 1.08) * (front ? 0.165 : 0.13) * perCm;
  const shHW    = front ? Math.max(chestHW * 1.1, 0.12 * len) : chestHW;
  const torso   = [[0.15, 0.032 * len], [0.17, shHW], [0.28, chestHW], [0.4, waistHW], [0.48, hipHW], [0.52, hipHW * 0.95]];
  const leg     = [[0, 0.05], [0.45, 0.03], [0.6, 0.036], [1, 0.018]];
  const interp  = (pts, t) => {
    for (let i = 1; i < pts.length; i++) {
      if (t <= pts[i][0]) { const [t0, v0] = pts[i - 1], [t1, v1] = pts[i]; return v0 + (v1 - v0) * (t - t0) / (t1 - t0); }
    }
    return pts[pts.length - 1][1];
  };
  const armAt = t => (0.028 - 0.01 * (t - 0.17) / 0.33) * len;
  const rows = [];
  for (let y = 0; y < H; y++) {
    const t = (y - top) / len, spans = [];
    const add = (c0, hw) => { if (hw > 0.5) spans.push([c0 - hw, c0 + hw]); };
    if (t >= 0 && t <= 1) {
      if (t < 0.13) {
        const r = 0.065 * len, d = (t - 0.065) * len;
        add(cx, Math.sqrt(Math.max(0, r * r - d * d)) * (front ? 0.8 : 0.9));
      } else if (t < 0.52) {
        const hw = t < 0.15 ? 0.032 * len : interp(torso, t);
        add(cx, hw);
        if (front && t >= 0.17 && t < 0.5) { const aw = armAt(t), off = hw + 2 + aw; add(cx - off, aw); add(cx + off, aw); }
      } else {
        const lw = interp(leg, (t - 0.52) / 0.48) * len;
        if (front) { const gap = Math.max(hipHW * 0.55, lw + 0.6); add(cx - gap, lw); add(cx + gap, lw); }
        else add(cx, lw * 1.1);
      }
    }
    spans.sort((a, b) => a[0] - b[0]);
    rows.push(spans.flatMap(([a, b]) => [Math.round(a), Math.round(b)]));
  }
  const nx = x => +(x / W).toFixed(3), ny = t => +((top + t * len) / H).toFixed(3);
  const shX = shHW * 0.8, hipX = hipHW * 0.55, armX = shHW + 2 + 0.025 * len;
  const lm = [
    nx(cx), ny(0.06), nx(cx + shX), ny(0.17), nx(cx - shX), ny(0.17),
    nx(cx + armX), ny(0.31), nx(cx - armX), ny(0.31), nx(cx + armX), ny(0.48), nx(cx - armX), ny(0.48),
    nx(cx + hipX), ny(0.5), nx(cx - hipX), ny(0.5), nx(cx + hipX), ny(0.74), nx(cx - hipX), ny(0.74),
    nx(cx + hipX), ny(0.97), nx(cx - hipX), ny(0.97),
  ];
  return { w: W, h: H, _rows: rows, lm, generic: true };
}

// Photo and outline of one check-in pose; a standard outline when there's no traced photo
async function bodyPoseData(ci, pose) {
  const id  = `bodyphoto_${ci.date}_${pose}`;
  const doc = ci.c.photos?.[pose] ? await bodyGetDoc(id) : null;
  const img = doc?.img ? await bodyLoadImg(id, doc.img) : null;
  let sil = doc?.sil ? bodySilDecode(doc.sil) : null;
  if (!sil) {
    const key = `${ci.date}_${pose}`;
    sil = bodyState.generic[key] || (bodyState.generic[key] = bodyGenericSil(pose, ci.c, bodyState.data.profile));
  }
  return { img, sil, hasPhoto: !!doc?.img };
}

// ── Drawing ────────────────────────────────────────────────────────────────

// Share of each run's half-width that is fat, by body region
const BODY_REGION = { head: 0.2, chest: 0.75, belly: 1.15, arm: 0.55, thigh: 0.8, calf: 0.4 };
const bodyFatShare = (bf, region) => Math.min(0.6, bf / 100 * BODY_REGION[region] * 1.3);

function bodyGeom(sil) {
  const lm = sil.lm, X = i => lm[i * 2] * sil.w, Y = i => lm[i * 2 + 1] * sil.h;
  const shY  = (Y(BL.shL) + Y(BL.shR)) / 2, hipY = (Y(BL.hipL) + Y(BL.hipR)) / 2;
  const knY  = (Y(BL.knL) + Y(BL.knR)) / 2;
  const cx   = (X(BL.shL) + X(BL.shR) + X(BL.hipL) + X(BL.hipR)) / 4;
  return { shY, hipY, knY, cx, T: Math.max(1, hipY - shY), X, Y };
}

function bodyRegion(g, y, isTorso) {
  if (y < g.shY - 0.05 * g.T) return 'head';
  if (y <= g.hipY + 0.05 * g.T) return !isTorso ? 'arm' : (y - g.shY) / g.T < 0.38 ? 'chest' : 'belly';
  return y < g.knY ? 'thigh' : 'calf';
}

// Each run as [centre, outer half-width, muscle half-width], moved from the photo's
// body-fat % to the target one, with muscle scaled by the lean-mass change
function bodyLayers(sil, g, bf0, bf1, leanRatio) {
  const ms = Math.sqrt(leanRatio);
  return sil._rows.map((runs, y) => {
    let torso = -1;
    if (y >= g.shY - 0.05 * g.T && y <= g.hipY + 0.05 * g.T) {
      let best = Infinity;
      for (let i = 0; i < runs.length; i += 2) {
        const d = runs[i] <= g.cx && runs[i + 1] >= g.cx ? 0 : Math.abs((runs[i] + runs[i + 1]) / 2 - g.cx);
        if (d < best) { best = d; torso = i; }
      }
    }
    const out = [];
    for (let i = 0; i < runs.length; i += 2) {
      const region = bodyRegion(g, y, i === torso);
      const c  = (runs[i] + runs[i + 1]) / 2, hw0 = (runs[i + 1] - runs[i]) / 2;
      const m  = hw0 * (1 - bodyFatShare(bf0, region)) * ms;
      out.push([c, m / (1 - bodyFatShare(bf1, region)), m]);
    }
    return out;
  });
}

function bodyCanvas(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  return { ctx, W: w, H: h, dpr };
}

function bodyDrawPhoto(canvas, img) {
  const { ctx, W, H, dpr } = bodyCanvas(canvas);
  if (!img) {
    ctx.fillStyle = '#7A90B0';
    ctx.font = `${13 * dpr}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('No photo for this view', W / 2, H / 2);
    return;
  }
  const k = Math.min(W / img.naturalWidth, H / img.naturalHeight);
  const w = img.naturalWidth * k, h = img.naturalHeight * k;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

function bodyDrawSee(canvas, sil, layers, img, bf, pose) {
  const { ctx, W, H, dpr } = bodyCanvas(canvas);
  // Fit the body, with room for it to grow a little
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  layers.forEach((row, y) => row.forEach(([c, hw]) => {
    x0 = Math.min(x0, c - hw); x1 = Math.max(x1, c + hw); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
  }));
  if (!isFinite(x0)) return;
  const padX = (x1 - x0) * 0.12, padY = (y1 - y0) * 0.03;
  x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
  const s  = Math.min(W / (x1 - x0), H / (y1 - y0));
  const ox = (W - (x1 - x0) * s) / 2 - x0 * s, oy = (H - (y1 - y0) * s) / 2 - y0 * s;
  const map = { x: gx => ox + gx * s, y: gy => oy + gy * s };

  if (img) { // the photo, faint, so the face stays recognisable
    ctx.save();
    ctx.globalAlpha = 0.2;
    ctx.filter = 'grayscale(1)';
    ctx.drawImage(img, ox, oy, sil.w * s, sil.h * s);
    ctx.restore();
  }
  const band = (color, pick) => {
    ctx.fillStyle = color;
    layers.forEach((row, y) => row.forEach(r => {
      const hw = pick(r);
      ctx.fillRect(map.x(r[0] - hw), map.y(y), 2 * hw * s, s + 0.6);
    }));
  };
  band('rgba(250,204,21,0.82)', r => r[1]); // fat
  band('rgba(220,38,38,0.9)', r => r[2]);   // muscle
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; // skin edge
  layers.forEach((row, y) => row.forEach(([c, hw]) => {
    ctx.fillRect(map.x(c - hw) - dpr / 2, map.y(y), dpr * 1.2, s + 0.6);
    ctx.fillRect(map.x(c + hw) - dpr / 2, map.y(y), dpr * 1.2, s + 0.6);
  }));
  if (pose === 'front') bodyMuscleLines(ctx, bodyGeom(sil), layers, map, s, bf, dpr);
}

// Muscle-group lines on the front view, clearer as body fat drops
function bodyMuscleLines(ctx, g, layers, map, s, bf, dpr) {
  if (g.T < 10) return; // landmarks don't look like a standing body
  const alpha = Math.min(0.9, Math.max(0.2, (32 - bf) / 22));
  ctx.strokeStyle = `rgba(69,10,10,${alpha})`;
  ctx.lineWidth = 1.6 * dpr;
  ctx.lineCap = 'round';
  const at = tt => {
    const y = Math.round(g.shY + tt * g.T), row = layers[y] || [];
    let best = null;
    for (const r of row) if (!best || Math.abs(r[0] - g.cx) < Math.abs(best[0] - g.cx)) best = r;
    return best ? { y, c: best[0], m: best[2] } : null;
  };
  const P = (x, y) => [map.x(x), map.y(y)];
  const line = (a, b, c, d) => { ctx.beginPath(); ctx.moveTo(...P(a, b)); ctx.lineTo(...P(c, d)); ctx.stroke(); };

  const top = at(0.12), bot = at(0.92);
  if (top && bot) line(top.c, top.y, bot.c, bot.y); // centre line
  const pec = at(0.3);
  if (pec) for (const k of [-1, 1]) { // lower edge of each pec
    ctx.beginPath();
    ctx.moveTo(...P(pec.c, pec.y - 0.04 * g.T));
    ctx.quadraticCurveTo(...P(pec.c + k * 0.5 * pec.m, pec.y + 0.08 * g.T), ...P(pec.c + k * 0.9 * pec.m, pec.y - 0.1 * g.T));
    ctx.stroke();
  }
  for (const tt of [0.46, 0.6, 0.74]) { const r = at(tt); if (r) line(r.c - 0.36 * r.m, r.y, r.c + 0.36 * r.m, r.y); } // abs
  const a1 = at(0.38), a2 = at(0.9), o1 = at(0.5), o2 = at(0.86);
  for (const k of [-1, 1]) {
    if (a1 && a2) line(a1.c + k * 0.4 * a1.m, a1.y, a2.c + k * 0.3 * a2.m, a2.y);   // sides of the abs
    if (o1 && o2) line(o1.c + k * 0.55 * o1.m, o1.y, o2.c + k * 0.8 * o2.m, o2.y);  // obliques
  }
  for (const i of [BL.shL, BL.shR]) { // shoulder caps
    ctx.beginPath();
    ctx.arc(map.x(g.X(i)), map.y(g.Y(i) + 0.06 * g.T), 0.14 * g.T * s, Math.PI * 0.95, Math.PI * 2.05);
    ctx.stroke();
  }
  for (const [h, k] of [[BL.hipL, BL.knL], [BL.hipR, BL.knR]]) { // thighs
    const hx = g.X(h), hy = g.Y(h), kx = g.X(k), ky = g.Y(k);
    if (ky - hy < g.T * 0.3) continue;
    line(hx, hy + 0.15 * (ky - hy), kx, ky - 0.12 * (ky - hy));
    ctx.beginPath();
    ctx.ellipse(map.x(kx + (g.cx - kx) * 0.12), map.y(ky - 0.18 * (ky - hy)), 0.05 * g.T * s, 0.11 * g.T * s, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
}

// A slice through the waist, seen from above: skin, fat under the skin, muscle,
// and the organs with the fat around them (belly at the top, spine at the bottom)
function bodyCrossSection(waist, bf, leanRatio) {
  const ar = 1.35, aOf = C => C / (Math.PI * (1 + 1 / ar));
  const k   = 92 / aOf(130); // px per cm, so a 130 cm waist fills the box
  const a   = aOf(waist) * k, b = a / ar;
  const fatCm = Math.min(5, Math.max(0.3, 0.11 * bf - 0.5));
  const fat = fatCm * k, mus = 1.5 * Math.sqrt(leanRatio) * k;
  const ca  = Math.max(4, a - fat - mus), cb = Math.max(3, b - fat - mus);
  const v   = Math.sqrt(Math.min(0.5, Math.max(0.04, (bf - 6) / 45)));
  const lvl = bf < 15 ? 'low' : bf < 25 ? 'moderate' : 'high';
  const cx = 110, cy = 72, n = x => x.toFixed(1);
  return `<svg viewBox="0 0 220 144" role="img" aria-label="Waist cross-section">
      <ellipse cx="${cx}" cy="${cy}" rx="${n(a)}" ry="${n(b)}" fill="#FACC15" fill-opacity=".85" stroke="#fff" stroke-opacity=".7"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${n(a - fat)}" ry="${n(b - fat)}" fill="#DC2626"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${n(ca)}" ry="${n(cb)}" fill="#F9A8D4" fill-opacity=".9"/>
      <ellipse cx="${cx}" cy="${n(cy - cb * 0.15)}" rx="${n(ca * v)}" ry="${n(cb * v)}" fill="#FB923C"/>
      <circle cx="${cx}" cy="${n(cy + cb * 0.72)}" r="${n(cb * 0.2)}" fill="#E5E7EB"/>
    </svg>
    <div class="body-legend">
      <span class="body-xs-title">Waist slice (from above)</span>
      <span><i style="background:#FACC15"></i>Fat under skin ≈ ${fatCm.toFixed(1)} cm</span>
      <span><i style="background:#DC2626"></i>Muscle</span>
      <span><i style="background:#FB923C"></i>Belly fat around organs: ${lvl}</span>
      <span><i style="background:#F9A8D4"></i>Organs</span>
    </div>`;
}

const BODY_SEE_LEGEND = `<div class="body-legend"><span><i style="background:#FACC15"></i>Fat</span>
  <span><i style="background:#DC2626"></i>Muscle</span><span>Estimated from your measurements, not a scan</span></div>`;

function bodyStatsHtml(items) {
  return items.map(([k, v, sub]) => `<div class="body-stat"><small>${k}</small><strong>${v}</strong>${sub ? `<span>${sub}</span>` : ''}</div>`).join('');
}

const bodySigned = (v, d = 1) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;

// ── Body Transformation tab ────────────────────────────────────────────────

async function loadBodyTab() {
  const gate = $b('body-gate'), content = $b('body-content');
  try {
    if (!state.dietSettings) await loadDietSettings();
    await Promise.all([bodyLoad(true), getWeightEntries()]);
  } catch (e) {
    console.error('Body load failed', e);
    showToast('Could not load Body Transformation');
    return;
  }
  const prof = bodyState.data.profile;
  const ins  = bodyCheckins().filter(x => x.bf != null);
  const problem = !prof ? 'Fill in your <strong>Body profile</strong> on the Diet tab first.'
    : !ins.length ? 'Do your first <strong>Weekly check-in</strong> on the Diet tab. It becomes Week 0 of your plan.' : '';
  gate.classList.toggle('hidden', !problem);
  content.classList.toggle('hidden', !!problem);
  if (problem) { $b('body-gate-msg').innerHTML = problem; return; }

  bodyState.ins   = ins;
  bodyState.start = ins[0];
  const today = todayStr();
  state.regMonthCache = {}; // food may have been logged on another device
  bodyState.avg  = await bodyDietStats(bodyAddDays(today, -27), today, ins[ins.length - 1].weight);
  await bodyLoadLogs(today);
  bodyState.plan = { ...(bodyState.data.plan || bodyDefaultPlan(bodyState.avg, bodyState.start, prof)) };
  bodyProjectAll();

  const sel = $b('body-right-date');
  sel.innerHTML = [...ins].reverse().map(ci =>
    `<option value="${ci.date}">Week ${Math.round(bodyDaysBetween(ins[0].date, ci.date) / 7)} · ${bodyShortDate(ci.date)}</option>`).join('');
  const slider = $b('body-week');
  if (!slider.dataset.set) { // start the slider at this week of the plan
    slider.value = Math.min(BODY_WEEKS, Math.max(0, Math.round(bodyDaysBetween(ins[0].date, today) / 7)));
    slider.dataset.set = '1';
  }
  bodyFillPlanForm();
  bodySyncToggles();
  bodyRenderPlanInfo();
  bodyRenderFuture();
  bodyRenderLeft();
  bodyRenderRight();
  bodyRenderVerdict();
  bodyRenderCoach();
}

// What was really eaten and burned each week since Week 0 (the current week so far),
// and over the last 14 days, from the Diet tab. Burn is at the Week 0 weight, like the plan's.
async function bodyLoadLogs(today) {
  const s = bodyState.start;
  bodyState.nowWk = Math.max(0, Math.floor(bodyDaysBetween(s.date, today) / 7));
  const n = Math.min(BODY_WEEKS, bodyState.nowWk + 1);
  bodyState.weekly = await Promise.all(Array.from({ length: n }, (_, i) => {
    const from = bodyAddDays(s.date, i * 7), end = bodyAddDays(from, 6);
    return bodyDietStats(from, end < today ? end : today, s.weight);
  }));
  const from14 = bodyAddDays(today, -13);
  bodyState.pace = await bodyDietStats(from14 > s.date ? from14 : s.date, today, s.weight);
}

function bodyProjectAll() {
  const { start, plan, weekly, pace, nowWk } = bodyState, prof = bodyState.data.profile;
  // My pace: the logged weeks as they happened, then the last 14 days repeated
  const real = i => i < nowWk ? weekly[i] : pace;
  bodyState.proj = {
    mid:  bodyProject(start, prof, plan),
    slow: bodyProject(start, prof, plan, 0.75),
    fast: bodyProject(start, prof, plan, 1.15),
    pace: bodyProject(start, prof, plan, 1, real),
  };
}

// Weight over the 26 weeks: plan with its range, my pace (dashed), check-ins (dots)
function bodyChartSvg(wk) {
  const p = bodyState.proj, s = bodyState.start, ins = bodyState.ins;
  const pts = ins.map(ci => [bodyDaysBetween(s.date, ci.date) / 7, ci.weight]).filter(([x]) => x <= BODY_WEEKS);
  const all = [...p.slow, ...p.fast, ...p.pace].map(x => x.w).concat(pts.map(x => x[1]));
  const lo = Math.floor(Math.min(...all) - 0.5), hi = Math.ceil(Math.max(...all) + 0.5);
  const L = 30, R = 316, T = 8, B = 96;
  const X = w => L + (R - L) * w / BODY_WEEKS, Y = v => B - (B - T) * (v - lo) / (hi - lo || 1);
  const line = arr => arr.map((x, i) => `${X(i).toFixed(1)},${Y(x.w).toFixed(1)}`).join(' ');
  const band = line(p.fast) + ' ' + p.slow.map((x, i) => [i, x]).reverse().map(([i, x]) => `${X(i).toFixed(1)},${Y(x.w).toFixed(1)}`).join(' ');
  const now = Math.min(BODY_WEEKS, bodyDaysBetween(s.date, todayStr()) / 7);
  return `<svg viewBox="0 0 320 112" class="body-chart" role="img" aria-label="Weight over 26 weeks">
      <text x="${L - 4}" y="${T + 4}" text-anchor="end">${hi}</text>
      <text x="${L - 4}" y="${B}" text-anchor="end">${lo}</text>
      <text x="${L}" y="110">Wk 0</text><text x="${R}" y="110" text-anchor="end">Wk 26</text>
      <line x1="${L}" y1="${B}" x2="${R}" y2="${B}" class="axis"/>
      <polygon points="${band}" class="band"/>
      <polyline points="${line(p.mid)}" class="plan"/>
      <polyline points="${line(p.pace)}" class="pace"/>
      <line x1="${X(now)}" y1="${T}" x2="${X(now)}" y2="${B}" class="today"/>
      ${pts.map(([x, v]) => `<circle cx="${X(x).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3" class="dot"/>`).join('')}
      <line x1="${X(wk)}" y1="${T}" x2="${X(wk)}" y2="${B}" class="marker"/>
    </svg>
    <div class="body-legend"><span><i style="background:var(--primary)"></i>Plan (shaded: likely range)</span>
      <span><i style="background:var(--amber)"></i>My pace (dashed)</span><span><i style="background:var(--green)"></i>Check-ins</span>
      <span>Today: grey line</span></div>`;
}

// Where the My pace numbers come from
function bodyPaceNote() {
  const { pace, nowWk, weekly } = bodyState, plan = bodyState.plan;
  const logged = weekly.slice(0, nowWk).filter(w => w.intake != null).length;
  const parts = [];
  parts.push(nowWk ? `Weeks 0–${nowWk - 1}: what you logged (${logged} of ${nowWk} weeks have complete food days; others use the plan).` : 'No full week logged yet.');
  parts.push(`From now: your last 14 days repeated: ${pace.intake != null ? `<b>${Math.round(pace.intake)} kcal/day</b> eaten (${pace.foodDays} complete days)` : `plan calories (no complete food days: tap <b>Mark day complete</b> on the Diet tab)`}, `
    + `exercise ${pace.burn != null ? `<b>${Math.round(pace.burn)} kcal/day</b>` : `${plan.burn} kcal/day (plan; no workouts logged)`}, `
    + `strength ${pace.strength != null ? pace.strength.toFixed(1) : plan.strength}×/week.`);
  return parts.map(x => `<p>${x}</p>`).join('');
}

function bodySetToggle(side, kind, value) {
  bodyState[kind][side] = value;
  bodySyncToggles();
  side === 'left' ? bodyRenderLeft() : bodyRenderRight();
}

function bodySyncToggles() {
  document.querySelectorAll('.body-toggle button').forEach(b =>
    b.classList.toggle('active', bodyState[b.dataset.kind][b.dataset.side] === b.dataset.v));
}

function bodyWeekInput() {
  cancelAnimationFrame(bodyState.raf);
  bodyState.raf = requestAnimationFrame(bodyRenderLeft);
}

async function bodyRenderLeft() {
  const token = ++bodyState.token.left;
  const wk = +$b('body-week').value, s = bodyState.start, p = bodyState.proj;
  const pace = bodyState.track.left === 'pace';
  const pt = (pace ? p.pace : p.mid)[wk], slow = p.slow[wk], fast = p.fast[wk];
  const waist = bodyWaistAt(pt.bf);
  $b('body-week-label').textContent = `Week ${wk} · ${bodyShortDate(bodyAddDays(s.date, wk * 7))}`;
  $b('body-left-chart').innerHTML = bodyChartSvg(wk);
  $b('body-left-track').innerHTML = pace ? bodyPaceNote() : '';
  $b('body-left-stats').innerHTML = bodyStatsHtml([
    ['Weight', `${pt.w.toFixed(1)} kg`, !wk ? 'Week 0' : pace ? `plan ${p.mid[wk].w.toFixed(1)} (${bodySigned(pt.w - p.mid[wk].w)})` : `range ${fast.w.toFixed(1)}–${slow.w.toFixed(1)}`],
    ['Body fat', `${pt.bf.toFixed(1)}%`, wk ? `${bodySigned(pt.bf - s.bf)} points` : ''],
    ['Waist', `${waist.toFixed(1)} cm`, wk ? `${bodySigned(waist - s.c.waist)} cm` : ''],
    ['Fat', `${pt.fm.toFixed(1)} kg`, wk ? `${bodySigned(pt.fm - s.fm)} kg` : ''],
    ['Lean (muscle etc.)', `${pt.lm.toFixed(1)} kg`, wk ? `${bodySigned(pt.lm - s.lm)} kg` : ''],
    [pace && wk < bodyState.nowWk ? 'Ate' : pace ? 'Eating' : 'Eat about', `${Math.round(pt.intake)} kcal`, `burn ≈ ${Math.round(pt.tdee)} kcal/day`],
  ]);

  const pose = bodyState.pose.left, see = bodyState.view.left === 'see';
  const canvas = $b('body-left-canvas'), note = $b('body-left-note');
  const base = await bodyPoseData(s, pose);
  if (token !== bodyState.token.left) return;
  $b('body-left-xs').innerHTML = see ? bodyCrossSection(waist, pt.bf, pt.lm / s.lm) : '';
  if (see) {
    const sil = base.sil;
    bodyDrawSee(canvas, sil, bodyLayers(sil, bodyGeom(sil), s.bf, pt.bf, pt.lm / s.lm), base.img, pt.bf, pose);
    note.innerHTML = (sil.generic ? `No traced ${pose} photo at Week 0, so this is a standard shape. ` : '') + BODY_SEE_LEGEND;
    return;
  }
  // Normal view: the future-you image for the nearest month, Week 0 photo before Month 1
  const month = Math.round(wk / (BODY_WEEKS / 6));
  let img = base.img, msg = month ? '' : 'Week 0 photo';
  if (month) {
    const fid = `bodyfuture_${month}_${pose}`;
    const doc = bodyState.data.future[`${month}_${pose}`] ? await bodyGetDoc(fid).catch(() => null) : null;
    if (token !== bodyState.token.left) return;
    if (doc?.img) { img = await bodyLoadImg(fid, doc.img); msg = `Month ${month} future-you image (AI illustration)`; }
    else msg = `No Month ${month} ${pose} image yet, showing Week 0. Make one under "Future-you images" below.`;
  }
  if (token !== bodyState.token.left) return;
  bodyDrawPhoto(canvas, img);
  note.textContent = msg;
}

async function bodyRenderRight() {
  const token = ++bodyState.token.right;
  const date = $b('body-right-date').value, s = bodyState.start;
  const ci = bodyState.ins.find(x => x.date === date) || bodyState.ins[bodyState.ins.length - 1];
  const wk = bodyDaysBetween(s.date, ci.date) / 7;
  const plan = bodyPlanAt(Math.min(BODY_WEEKS, wk));
  const vs = (v, pv, unit, d = 1) => wk > 0 ? `plan ${pv.toFixed(d)}${unit} (${bodySigned(v - pv, d)})` : 'Week 0';
  $b('body-right-stats').innerHTML = bodyStatsHtml([
    ['Weight', `${ci.weight.toFixed(1)} kg`, vs(ci.weight, plan.w, ' kg')],
    ['Body fat', `${ci.bf.toFixed(1)}%`, vs(ci.bf, plan.bf, '%')],
    ['Waist', `${ci.c.waist.toFixed(1)} cm`, wk > 0 ? `${bodySigned(ci.c.waist - s.c.waist)} cm since Week 0` : ''],
    ['Fat', `${ci.fm.toFixed(1)} kg`, wk > 0 ? `${bodySigned(ci.fm - s.fm)} kg since Week 0` : ''],
    ['Lean (muscle etc.)', `${ci.lm.toFixed(1)} kg`, wk > 0 ? `${bodySigned(ci.lm - s.lm)} kg since Week 0` : ''],
    ['Entered weight', `${(+ci.c.weight).toFixed(1)} kg`, ci.weight !== ci.c.weight ? 'stats use the 7-day average' : ''],
    // Tape measurements: chest and arm should hold or grow while waist drops (muscle kept)
    ...[['Chest', 'chest'], ['Upper arm', 'arm'], ['Thigh', 'thigh']].filter(([, k]) => ci.c[k]).map(([label, k]) => {
      const first = bodyState.ins.find(x => x.c[k]);
      return [label, `${(+ci.c[k]).toFixed(1)} cm`, first && first.date < ci.date ? `${bodySigned(ci.c[k] - first.c[k])} cm since ${bodyShortDate(first.date)}` : ''];
    }),
  ]);

  const pose = bodyState.pose.right, see = bodyState.view.right === 'see';
  const canvas = $b('body-right-canvas'), note = $b('body-right-note');
  const pd = await bodyPoseData(ci, pose);
  if (token !== bodyState.token.right) return;
  $b('body-right-xs').innerHTML = see ? bodyCrossSection(ci.c.waist, ci.bf, ci.lm / s.lm) : '';
  if (see) {
    bodyDrawSee(canvas, pd.sil, bodyLayers(pd.sil, bodyGeom(pd.sil), ci.bf, ci.bf, 1), pd.img, ci.bf, pose);
    note.innerHTML = (pd.sil.generic ? `No traced ${pose} photo this week, so this is a standard shape. ` : '') + BODY_SEE_LEGEND;
  } else {
    bodyDrawPhoto(canvas, pd.img);
    note.textContent = pd.hasPhoto ? '' : `No ${pose} photo in this check-in.`;
  }
}

// On track or not, and the real daily burn measured from food logs and check-ins
async function bodyRenderVerdict() {
  const box = $b('body-verdict'), ins = bodyState.ins, s = bodyState.start, last = ins[ins.length - 1];
  const today = todayStr(), plan = bodyState.plan;
  const nowWk = Math.min(BODY_WEEKS, Math.max(0, bodyDaysBetween(s.date, today) / 7));
  const now = bodyPlanAt(nowWk);
  let cls = '', head, lines = [];
  if (ins.length < 2) {
    head = `Week 0 saved on ${bodyShortDate(s.date)}. Next check-in: ${bodyShortDate(bodyAddDays(s.date, 7))}.`;
  } else {
    const days = bodyDaysBetween(s.date, last.date), wk = days / 7;
    const pl = bodyPlanAt(Math.min(BODY_WEEKS, wk));
    const diff = last.weight - pl.w, tol = Math.max(0.5, 0.15 * Math.abs(s.weight - pl.w));
    if (diff > tol) { cls = 'warn'; head = `Behind plan by ${diff.toFixed(1)} kg at week ${wk.toFixed(1)}`; }
    else if (diff < -tol) { cls = 'ok'; head = `Ahead of plan by ${(-diff).toFixed(1)} kg at week ${wk.toFixed(1)}`; }
    else { cls = 'ok'; head = `On track at week ${wk.toFixed(1)}`; }
    lines.push(`${last.weight.toFixed(1)} kg vs plan ${pl.w.toFixed(1)} kg · body fat ${last.bf.toFixed(1)}% vs ${pl.bf.toFixed(1)}% · waist ${bodySigned(last.c.waist - s.c.waist)} cm since Week 0.`);
    if (days >= 14) {
      const st = await bodyDietStats(s.date, bodyAddDays(last.date, -1), last.weight);
      if (st.foodDays >= 7) {
        const dE   = (last.fm - s.fm) * BODY_FAT_KCAL + (last.lm - s.lm) * BODY_LEAN_KCAL;
        const real = st.intake - dE / days;
        lines.push(`Your real daily burn ≈ <b>${Math.round(real)} kcal</b> (the plan assumed ${Math.round(pl.tdee)}). To keep a ${plan.deficit} kcal deficit, eat about <b>${Math.round(real - plan.deficit)} kcal a day</b>.`);
      } else {
        lines.push('To measure your real daily burn, mark food days complete on the Diet tab: at least 7 between check-ins.');
      }
    } else {
      lines.push('Your real daily burn is measured once your check-ins are 2 weeks apart.');
    }
  }
  const r = await bodyDietStats(bodyAddDays(today, -6), today, last.weight);
  const aim = Math.round(1.6 * last.weight);
  lines.push(`Last 7 days: ${r.intake ? `${Math.round(r.intake)} kcal/day eaten` : 'no complete food days'} (plan now: about ${Math.round(now.intake)}), `
    + `protein ${r.proteinG ? `${Math.round(r.proteinG)} g/day` : '—'} (aim ${aim} g+), ${r.sessions} workout${r.sessions === 1 ? '' : 's'}.`);
  const pe = bodyState.proj.pace[BODY_WEEKS], me = bodyState.proj.mid[BODY_WEEKS];
  lines.push(`At your current pace you'd be <b>${pe.w.toFixed(1)} kg</b> and ${pe.bf.toFixed(1)}% body fat at Week 26 (plan: ${me.w.toFixed(1)} kg, ${me.bf.toFixed(1)}%). See <b>My pace</b> on the left.`);
  box.className = `card body-verdict ${cls}`;
  box.innerHTML = `<h3>${head}</h3>${lines.map(l => `<p>${l}</p>`).join('')}`;
}

// ── Weekly coach: Gemini compares the week with the plan and suggests changes ──
// Runs only when asked (one call a week), and the answer is saved with the check-in.

function bodyRenderCoach() {
  const box = $b('body-coach'), last = bodyState.ins[bodyState.ins.length - 1];
  const adv = bodyState.data.advice[last.date];
  const btn = $b('body-coach-btn');
  btn.textContent = adv ? 'Ask again' : `Get advice for ${bodyShortDate(last.date)}`;
  btn.className = adv ? 'btn-secondary' : 'btn-primary';
  if (!adv) {
    const older = Object.keys(bodyState.data.advice).sort().pop();
    box.innerHTML = `<p class="card-hint">${older ? `Last advice was for ${bodyShortDate(older)}. ` : ''}After each weekly check-in, tap the button: it compares your check-in, photos and the last 7 days of food and workouts with the plan.</p>`;
    return;
  }
  const list = (title, items, cls) => items?.length ? `<h4 class="${cls}">${title}</h4><ul>${items.map(x => `<li>${escHtml(x)}</li>`).join('')}</ul>` : '';
  box.innerHTML = `<p class="body-coach-sum">${escHtml(adv.summary || '')}</p>
    ${list('🍽 Diet', adv.diet, 'diet')}${list('🏋 Workout', adv.workout, 'wo')}${list('👍 Keep doing', adv.keep, 'keep')}
    ${adv.photo ? `<p class="card-hint">📸 ${escHtml(adv.photo)}</p>` : ''}
    <p class="card-hint">For the check-in of ${bodyShortDate(last.date)} · made ${new Date(adv.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · AI advice, use your judgement</p>`;
}

// Everything the coach needs, as short text
async function bodyCoachFacts() {
  const { start: s, ins, plan, proj } = bodyState, prof = bodyState.data.profile;
  const last = ins[ins.length - 1], prev = ins.length > 1 ? ins[ins.length - 2] : null;
  const wk = bodyDaysBetween(s.date, last.date) / 7, pl = bodyPlanAt(Math.min(BODY_WEEKS, wk));
  const ci = x => `${bodyShortDate(x.date)}: weight ${x.weight.toFixed(1)} kg, body fat ${x.bf.toFixed(1)}%, waist ${x.c.waist} cm, neck ${x.c.neck}`
    + ['chest', 'arm', 'thigh', 'hip'].filter(k => x.c[k]).map(k => `, ${k} ${x.c[k]}`).join('') + ' cm';
  const end = todayStr();
  const from = bodyAddDays(end, -6);
  const months = [...new Set([from.slice(0, 7), end.slice(0, 7)])];
  const md = {};
  await Promise.all(months.map(async m => { md[m] = await getRegMonthData(m); }));
  const days = [], foods = {};
  for (let ds = from; ds <= end; ds = bodyAddDays(ds, 1)) {
    const d = md[ds.slice(0, 7)]?.days?.[ds] || {};
    const f = d.foods || [], t = dietCalcTotals(f);
    for (const x of f) {
      const k = (x.name || '?').trim().toLowerCase(), kc = (x.calories_per_unit || 0) * (x.quantity || 1);
      foods[k] = foods[k] || { n: 0, kcal: 0 };
      foods[k].n++; foods[k].kcal += kc;
    }
    const wos = (d.workouts || []).map(w => `${FITNESS_LABELS[w.sub] || w.name || w.sub} ${w.mins || 0} min`).join(', ') || 'no workout';
    days.push(`${ds}: ${f.length ? `${t.kcal} kcal, protein ${Math.round(t.protein)} g, carbs ${Math.round(t.carbs)} g, fat ${Math.round(t.fat)} g${regFoodInGraph(d, ds) ? '' : ' (day not marked complete, may be missing food)'}` : 'no food logged'}; junk food: ${d.junk || 'not answered'}; ${wos}`);
  }
  const topFoods = Object.entries(foods).sort((a, b) => b[1].kcal - a[1].kcal).slice(0, 15)
    .map(([k, v]) => `${k} (${v.n}×, ${Math.round(v.kcal)} kcal total)`).join('; ');
  let real = '';
  if (bodyDaysBetween(s.date, last.date) >= 14) {
    const st = await bodyDietStats(s.date, bodyAddDays(last.date, -1), last.weight);
    if (st.foodDays >= 7) {
      const dE = (last.fm - s.fm) * BODY_FAT_KCAL + (last.lm - s.lm) * BODY_LEAN_KCAL;
      real = `Measured real daily burn since Week 0: about ${Math.round(st.intake - dE / bodyDaysBetween(s.date, last.date))} kcal (model assumed ${Math.round(pl.tdee)}).`;
    }
  }
  const pe = proj.pace[BODY_WEEKS], me = proj.mid[BODY_WEEKS];
  return [
    `Person: ${prof.sex}, ${prof.age} years, ${prof.height} cm, daily activity outside workouts: ${prof.activity}${prof.goal ? `, goal weight ${prof.goal} kg` : ''}.`,
    `Plan (6 months from ${bodyShortDate(s.date)}): daily deficit ${plan.deficit} kcal, exercise burn ${plan.burn} kcal/day, macros protein ${plan.protein}% carbs ${plan.carbs}% fat ${plan.fat}%, strength training ${plan.strength}×/week. Planned intake now about ${Math.round(bodyPlanAt(Math.min(BODY_WEEKS, wk)).intake)} kcal/day, protein aim ${Math.round(1.6 * last.weight)} g+/day.`,
    `Week 0 check-in: ${ci(s)}.`,
    prev ? `Previous check-in: ${ci(prev)}.` : '',
    `Latest check-in (week ${wk.toFixed(1)}): ${ci(last)}.`,
    `Plan expected at this week: weight ${pl.w.toFixed(1)} kg, body fat ${pl.bf.toFixed(1)}%.`,
    `At the current pace (last 14 days repeated): ${pe.w.toFixed(1)} kg and ${pe.bf.toFixed(1)}% at week 26; plan says ${me.w.toFixed(1)} kg and ${me.bf.toFixed(1)}%.`,
    real,
    `Last 7 days, day by day:\n${days.join('\n')}`,
    `Foods eaten in the last 7 days, most calories first: ${topFoods || 'none logged'}.`,
    `Weight is a 7-day average of the weight log where available. Body fat is from the US Navy tape formula (about ±3%).`,
  ].filter(Boolean).join('\n');
}

// Text and images to Gemini, JSON back (the Diet tab's text models also read images)
async function bodyGeminiJson(parts) {
  const key = state.dietSettings?.geminiApiKey;
  if (!key) throw new Error('Add your Gemini API key in Settings → Diet Settings first.');
  const errors = [];
  for (const model of DIET_MODELS) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 90000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.4, maxOutputTokens: 4096, responseMimeType: 'application/json' } }),
        signal: ctl.signal,
      });
      if (!res.ok) {
        let msg = await res.text();
        try { msg = JSON.parse(msg).error.message; } catch {}
        errors.push(`${model}: ${res.status} ${msg}`);
        continue;
      }
      const json = await res.json();
      const text = (json.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('');
      const m = text.match(/\{[\s\S]*\}/);
      if (m) return JSON.parse(m[0]);
      errors.push(`${model}: no answer`);
    } catch (e) {
      errors.push(`${model}: ${e.name === 'AbortError' ? 'timed out' : e.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(errors.join('\n'));
}

async function bodyCoach() {
  const btn = $b('body-coach-btn'), box = $b('body-coach');
  const { start: s, ins } = bodyState, last = ins[ins.length - 1];
  btn.disabled = true;
  box.innerHTML = '<p class="card-hint">Looking at your week… (about 20 seconds)</p>';
  try {
    const facts = await bodyCoachFacts();
    // Photos: Week 0 and latest front, and this month's target picture when there is one
    const imgs = [];
    const addImg = async (id, label) => {
      const doc = await bodyGetDoc(id).catch(() => null);
      if (!doc?.img) return;
      const [head, data] = doc.img.split(',');
      imgs.push({ text: label }, { inline_data: { mime_type: head.match(/data:([^;]+)/)?.[1] || 'image/jpeg', data } });
    };
    if (s.c.photos?.front) await addImg(`bodyphoto_${s.date}_front`, 'Photo: Week 0, front.');
    if (last !== s && last.c.photos?.front) await addImg(`bodyphoto_${last.date}_front`, 'Photo: latest check-in, front.');
    const m = Math.max(1, Math.round(bodyDaysBetween(s.date, last.date) / 7 / (BODY_WEEKS / 6)));
    if (bodyState.data.future[`${m}_front`]) await addImg(`bodyfuture_${m}_front`, `Picture: AI target for month ${m} (an illustration, not real).`);
    const prompt = `You are a practical fitness and nutrition coach. Here is one week of a person's body transformation plan.
${facts}

Compare the latest check-in with the plan and the previous check-in, and look at what they ate and how they trained in the last 7 days.
Give specific, doable changes for next week. Name actual foods from their log to cut down, swap or keep (for example "biryani 3 times: keep it to once, half plate, add raita and salad"), with rough calories saved.
For workouts, say what to add or change (cardio minutes, strength sessions, steps) based on what they logged.
If they are on track, say so and keep changes small. If losing faster than about 1% of body weight a week, or chest/arm dropping, suggest eating a bit more protein or calories to protect muscle.
If food days are not marked complete or logs look incomplete, say that the numbers may be off.
Never suggest under 1500 kcal/day for men or 1200 for women, crash diets, or supplements beyond protein powder. Keep every point to one or two sentences.
${imgs.length ? 'Photos are attached. Only mention changes you can clearly see, and be kind; skip it if unclear.' : ''}
Reply with JSON only: {"summary": "2-3 sentences: how the week went against the plan", "diet": ["3-5 points"], "workout": ["2-4 points"], "keep": ["1-3 things going well"], "photo": "one sentence on the photos, or empty"}`;
    const adv = await bodyGeminiJson([{ text: prompt }, ...imgs]);
    const clean = a => Array.isArray(a) ? a.map(String).slice(0, 6) : [];
    const saved = { at: Date.now(), summary: String(adv.summary || ''), diet: clean(adv.diet), workout: clean(adv.workout), keep: clean(adv.keep), photo: String(adv.photo || '') };
    await bodySetField('advice', last.date, saved);
    bodyRenderCoach();
  } catch (e) {
    console.error('Coach failed', e);
    box.innerHTML = `<p class="card-hint">Couldn't get advice: ${escHtml(e.message).slice(0, 300)}</p>`;
  } finally {
    btn.disabled = false;
  }
}

// ── Plan form ──────────────────────────────────────────────────────────────

const BODY_PLAN_FIELDS = ['deficit', 'burn', 'protein', 'carbs', 'fat', 'strength'];

function bodyFillPlanForm() {
  BODY_PLAN_FIELDS.forEach(k => { $b(`body-p-${k}`).value = bodyState.plan[k]; });
}

function bodyPlanInput() {
  for (const k of BODY_PLAN_FIELDS) {
    const v = parseFloat($b(`body-p-${k}`).value);
    if (!isNaN(v) && v >= 0) bodyState.plan[k] = v;
  }
  bodyProjectAll();
  bodyRenderPlanInfo();
  bodyRenderFuture();
  bodyWeekInput();
}

function bodyRenderPlanInfo() {
  const { plan, start: s, proj } = bodyState, w0 = proj.mid[0], end = proj.mid[BODY_WEEKS];
  const perWeek = s.weight - proj.mid[1].w;
  const protG = w0.intake * plan.protein / 100 / 4;
  const sum = plan.protein + plan.carbs + plan.fat;
  const warn = [];
  if (Math.round(sum) !== 100) warn.push(`Protein, carbs and fat add up to ${sum}%, not 100%.`);
  if (plan.deficit > 1000) warn.push('A deficit over 1000 kcal a day is aggressive: check with a doctor first.');
  if (w0.intake < 1200) warn.push(`Eating about ${Math.round(w0.intake)} kcal a day is very low.`);
  if (protG / s.weight < 1.6) warn.push(`Protein is ${(protG / s.weight).toFixed(1)} g per kg; 1.6+ protects muscle.`);
  if (plan.strength < 2) warn.push('Strength training 2+ times a week protects muscle.');
  const a = bodyState.avg;
  $b('body-plan-info').innerHTML = `
    <p>At Week 0 you burn about <b>${Math.round(w0.tdee)} kcal</b> a day, so eat about <b>${Math.round(w0.intake)} kcal</b>
      (protein ${Math.round(protG)} g = ${(protG / s.weight).toFixed(1)} g per kg).</p>
    <p>Week 26: <b>${end.w.toFixed(1)} kg</b> (${bodySigned(end.w - s.weight)} kg, range ${proj.fast[BODY_WEEKS].w.toFixed(1)}–${proj.slow[BODY_WEEKS].w.toFixed(1)}),
      body fat <b>${end.bf.toFixed(1)}%</b>, fat ${bodySigned(end.fm - s.fm)} kg, lean ${bodySigned(end.lm - s.lm)} kg.
      About ${perWeek.toFixed(2)} kg a week at the start, slowing as you get lighter.</p>
    <p>Your last 4 weeks: ${a.foodDays ? `${Math.round(a.intake)} kcal/day eaten on ${a.foodDays} complete days, protein ${Math.round(a.protein)}% · carbs ${Math.round(a.carbs)}% · fat ${Math.round(a.fat)}%` : 'no complete food days yet'};
      ${a.burn != null ? `exercise ≈ ${Math.round(a.burn)} kcal/day, strength ${a.strength.toFixed(1)}×/week` : 'no workouts logged'}.</p>
    ${warn.map(w => `<p class="body-warn">⚠ ${w}</p>`).join('')}`;
}

async function bodySavePlan() {
  const p = bodyState.plan;
  if (Math.round(p.protein + p.carbs + p.fat) !== 100) { showToast('Protein, carbs and fat must add up to 100%'); return; }
  try {
    await bodySetField('plan', null, { ...p });
    showToast('Plan saved');
    bodyRenderVerdict();
  } catch (e) {
    console.error('Plan save failed', e);
    showToast('Could not save, try again');
  }
}

function bodyUseAverages() {
  const a = bodyState.avg;
  if (!a || (a.foodDays < 5 && a.burn == null)) { showToast('Not enough Diet tab logs in the last 4 weeks yet'); return; }
  bodyState.plan = bodyDefaultPlan(a, bodyState.start, bodyState.data.profile);
  bodyFillPlanForm();
  bodyPlanInput();
  showToast(a.foodDays >= 5 ? 'Filled from your last 4 weeks. Save to keep it.' : 'Exercise filled in; need 5+ complete food days for the rest');
}

// ── Future-you images (made by the user in the free Gemini app) ────────────

function bodyFutureWeek(m) { return Math.round(m * BODY_WEEKS / 6); }

function bodyRenderFuture() {
  const fut = bodyState.data.future;
  $b('body-future-list').innerHTML = [1, 2, 3, 4, 5, 6].map(m => {
    const wk = bodyFutureWeek(m), pt = bodyState.proj.mid[wk];
    return `<div class="body-future-row">
      <div><strong>Month ${m}</strong> · Week ${wk}<br><small>${pt.w.toFixed(1)} kg · ${pt.bf.toFixed(1)}% body fat</small></div>
      <div class="body-future-actions">
        <button class="btn-primary" onclick="bodyGenerate(${m})">${BODY_POSES.every(p => fut[`${m}_${p}`]) ? 'Make again' : 'Generate'}</button>
        <button class="btn-secondary" onclick="bodyCopyPrompt(${m})">Copy prompt</button>
        ${BODY_POSES.map(p => `<button class="btn-secondary${fut[`${m}_${p}`] ? ' body-has' : ''}" onclick="bodyFuturePick(${m},'${p}')">${fut[`${m}_${p}`] ? '✓ ' : 'Upload '}${p}</button>`).join('')}
      </div>
    </div>`;
  }).join('');
}

function bodyFuturePrompt(m) {
  const s = bodyState.start, prof = bodyState.data.profile, pt = bodyState.proj.mid[bodyFutureWeek(m)];
  return `Edit the attached photo of me. Keep my face, hair, skin tone, height, pose, camera angle, lighting, background and shorts exactly the same. `
    + `Change only my body, so it looks like me at about ${pt.bf.toFixed(0)}% body fat and ${pt.w.toFixed(1)} kg `
    + `(now ${s.bf.toFixed(0)}% and ${s.weight.toFixed(1)} kg; height ${prof.height} cm; waist about ${bodyWaistAt(pt.bf).toFixed(0)} cm instead of ${s.c.waist.toFixed(0)} cm). `
    + `Keep it realistic, like a real progress photo at that body fat: not an idealized fitness-model look, and no more muscle than I have now. `
    + `Photorealistic, same framing and image size.`;
}

async function bodyCopyPrompt(m) {
  const text = bodyFuturePrompt(m);
  try {
    await navigator.clipboard.writeText(text);
    showToast(`Month ${m} prompt copied. Paste it into Gemini with your Week 0 photo.`, 4000);
  } catch {
    window.prompt('Copy this prompt:', text);
  }
}

function bodyFuturePick(m, pose) {
  const input = $b('body-future-file');
  input.dataset.month = m;
  input.dataset.pose  = pose;
  input.value = '';
  input.click();
}

async function bodySaveFuture(m, pose, blob) {
  const id = `bodyfuture_${m}_${pose}`;
  const { dataUrl } = await bodyPrepImage(blob);
  await bodyRef(id).set({ img: dataUrl });
  bodyForget(id);
  await bodySetField('future', `${m}_${pose}`, true);
}

async function bodyFutureFile(input) {
  const file = input.files?.[0], m = input.dataset.month, pose = input.dataset.pose;
  if (!file) return;
  try {
    showToast('Saving image…', 0);
    await bodySaveFuture(m, pose, file);
    showToast(`Month ${m} ${pose} image saved`);
    bodyRenderFuture();
    bodyRenderLeft();
  } catch (e) {
    console.error('Future image save failed', e);
    showToast('Could not save the image, try again');
  }
}

// ── Making future-you images with the Gemini key from Settings ─────────────
// Image models change names, so the key's own model list is asked for one that
// makes images; the fallback is the last known name.
let bodyImgModelsP = null;
function bodyImageModels(key) {
  if (!bodyImgModelsP) {
    bodyImgModelsP = fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${key}`)
      .then(r => r.ok ? r.json() : { models: [] })
      .then(j => {
        const names = (j.models || [])
          .filter(x => /image/i.test(x.name) && !/imagen/i.test(x.name) && (x.supportedGenerationMethods || []).includes('generateContent'))
          .map(x => x.name.replace(/^models\//, ''));
        // Flash before Pro (cheaper, faster), newest first
        names.sort((a, b) => (/flash/.test(b) - /flash/.test(a)) || b.localeCompare(a, undefined, { numeric: true }));
        return names.length ? names : ['gemini-2.5-flash-image'];
      })
      .catch(() => ['gemini-2.5-flash-image']);
  }
  return bodyImgModelsP;
}

class BodyQuotaError extends Error {}

// One edited photo: the prompt and the Week 0 photo in, an image Blob out
async function bodyGeminiImage(prompt, dataUrl) {
  const key = state.dietSettings?.geminiApiKey;
  if (!key) throw new Error('Add your Gemini API key in Settings → Diet Settings first.');
  const [head, b64] = dataUrl.split(',');
  const mime = head.match(/data:([^;]+)/)?.[1] || 'image/jpeg';
  const errors = [];
  let quota = false;
  for (const model of await bodyImageModels(key)) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 120000);
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ inline_data: { mime_type: mime, data: b64 } }, { text: prompt }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
        }),
        signal: ctl.signal,
      });
      if (!res.ok) {
        let msg = await res.text();
        try { msg = JSON.parse(msg).error.message; } catch {}
        if (res.status === 429 || /quota|billing|limit: 0|free tier/i.test(msg)) quota = true;
        errors.push(`${model}: ${res.status} ${msg}`);
        continue;
      }
      const json  = await res.json();
      const parts = json.candidates?.[0]?.content?.parts || [];
      const img   = parts.find(x => (x.inlineData || x.inline_data)?.data);
      if (!img) {
        const why = json.candidates?.[0]?.finishReason || parts.find(x => x.text)?.text || 'no image returned';
        errors.push(`${model}: ${String(why).slice(0, 200)}`);
        continue;
      }
      const d = img.inlineData || img.inline_data;
      return await (await fetch(`data:${d.mimeType || d.mime_type || 'image/png'};base64,${d.data}`)).blob();
    } catch (e) {
      errors.push(`${model}: ${e.name === 'AbortError' ? 'timed out' : e.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  console.error('Gemini image failed\n' + errors.join('\n'));
  if (quota) throw new BodyQuotaError(errors.join('\n'));
  throw new Error(errors[errors.length - 1] || 'No image model available for this key');
}

// Makes the month's front and side images from the Week 0 photos
async function bodyGenerate(m) {
  if (bodyState.genBusy) { showToast('Already making an image, please wait'); return; }
  const s = bodyState.start;
  const poses = BODY_POSES.filter(p => s.c.photos?.[p]);
  if (!poses.length) { showToast('Add a front or side photo to your Week 0 check-in first (Diet tab)', 4000); return; }
  bodyState.genBusy = true;
  const status = $b('body-future-status');
  let made = 0;
  try {
    const prompt = bodyFuturePrompt(m);
    for (const pose of poses) {
      status.textContent = `Making Month ${m} ${pose} image… (up to a minute)`;
      const doc = await bodyGetDoc(`bodyphoto_${s.date}_${pose}`);
      if (!doc?.img) continue;
      const blob = await bodyGeminiImage(prompt, doc.img);
      await bodySaveFuture(m, pose, blob);
      made++;
      bodyRenderFuture();
      bodyRenderLeft();
    }
    status.textContent = '';
    showToast(made ? `Month ${m}: ${made} image${made > 1 ? 's' : ''} made and saved` : 'No Week 0 photo found');
  } catch (e) {
    status.innerHTML = e instanceof BodyQuotaError
      ? `Google didn't allow your key to make images. Image models usually need billing turned on for the key, which costs money.
         Free way instead: tap <b>Copy prompt</b>, open the Gemini app, attach your Week 0 photo, paste, then <b>Upload</b> the result here.`
      : `Couldn't make the image: ${escHtml(e.message).slice(0, 300)}. You can use <b>Copy prompt</b> and the Gemini app instead.`;
  } finally {
    bodyState.genBusy = false;
  }
}

// Downscaled JPEG data URL (kept well under Firestore's 1 MB per document), and the canvas
async function bodyPrepImage(file, max = 900) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k  = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width  = Math.round(img.naturalWidth * k);
    cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    let q = 0.82, dataUrl = cv.toDataURL('image/jpeg', q);
    while (dataUrl.length > 600000 && q > 0.4) { q -= 0.15; dataUrl = cv.toDataURL('image/jpeg', q); }
    return { dataUrl, canvas: cv };
  } finally {
    URL.revokeObjectURL(url);
  }
}

let _bodyResize;
window.addEventListener('resize', () => {
  clearTimeout(_bodyResize);
  _bodyResize = setTimeout(() => {
    if ($b('tab-body')?.classList.contains('active') && bodyState.proj) { bodyRenderLeft(); bodyRenderRight(); }
  }, 150);
});

// ══════════════════════════════════════════════════════════════════════════
//  DIET TAB: body profile and weekly check-in
// ══════════════════════════════════════════════════════════════════════════

const BODY_CI_FIELDS = ['weight', 'waist', 'neck', 'hip', 'chest', 'arm', 'thigh'];

async function bodyRenderDietCards() {
  try {
    await Promise.all([bodyLoad(true), getWeightEntries()]);
  } catch (e) {
    console.error('Body profile load failed', e);
    return;
  }
  const prof = bodyState.data.profile || {};
  $b('bp-sex').value      = prof.sex || 'male';
  $b('bp-age').value      = prof.age || '';
  $b('bp-height').value   = prof.height || '';
  $b('bp-goal').value     = prof.goal || '';
  $b('bp-activity').value = prof.activity || 'desk';
  if (!$b('bc-date').value) $b('bc-date').value = todayStr();
  bodyCheckinDateChanged();
  bodyRenderCheckinTable();
  bodyRenderPhotoRefs();
}

async function bodySaveProfile() {
  const prof = {
    sex:      $b('bp-sex').value,
    age:      parseInt($b('bp-age').value, 10),
    height:   parseFloat($b('bp-height').value),
    goal:     parseFloat($b('bp-goal').value) || null,
    activity: $b('bp-activity').value,
  };
  if (!(prof.age >= 14 && prof.age <= 90)) { showToast('Enter your age'); return; }
  if (!(prof.height >= 120 && prof.height <= 230)) { showToast('Enter your height in cm'); return; }
  try {
    await bodyLoad();
    await bodySetField('profile', null, prof);
    showToast('Body profile saved');
  } catch (e) {
    console.error('Profile save failed', e);
    showToast('Could not save, try again');
  }
}

// Fills the form from that date's check-in, or the weight log, when there is one
function bodyCheckinDateChanged() {
  const date = $b('bc-date').value;
  const c = bodyState.data?.checkins?.[date];
  BODY_CI_FIELDS.forEach(k => { $b(`bc-${k}`).value = c?.[k] ?? ''; });
  if (!c && state.weightEntries?.[date]) $b('bc-weight').value = state.weightEntries[date];
  $b('bc-save').textContent = c ? 'Update check-in' : 'Save check-in';
}

function bodyRenderCheckinTable() {
  const prof = bodyState.data.profile;
  const rows = Object.keys(bodyState.data.checkins).sort().reverse().map(date => {
    const c = bodyState.data.checkins[date], bf = prof ? bodyNavyBF(c, prof) : null;
    const photos = BODY_POSES.filter(p => c.photos?.[p]).join(', ') || '—';
    return `<tr>
      <td><a href="#" onclick="event.preventDefault(); $b('bc-date').value='${date}'; bodyCheckinDateChanged()">${formatDate(date)}</a></td>
      <td>${c.weight}</td><td>${c.waist}</td><td>${bf == null ? '—' : bf.toFixed(1) + '%'}</td><td>${photos}</td>
      <td><button class="btn-danger" onclick="bodyDeleteCheckin('${date}')">✕</button></td>
    </tr>`;
  });
  $b('bc-tbody').innerHTML = rows.join('') || '<tr><td colspan="6" class="empty">No check-ins yet</td></tr>';
}

// Last check-in's photos beside the inputs, to match position and distance
async function bodyRenderPhotoRefs() {
  const last = Object.keys(bodyState.data.checkins).sort().pop();
  for (const pose of BODY_POSES) {
    const ref = $b(`bc-${pose}-ref`);
    ref.classList.add('hidden');
    if (!last || !bodyState.data.checkins[last].photos?.[pose]) continue;
    try {
      const doc = await bodyGetDoc(`bodyphoto_${last}_${pose}`);
      if (doc?.img) { ref.src = doc.img; ref.title = `Last check-in (${bodyShortDate(last)}): match this`; ref.classList.remove('hidden'); }
    } catch (e) { console.error('Photo load failed', e); }
  }
}

async function bodySaveCheckin() {
  const prof = bodyState.data?.profile;
  if (!prof) { showToast('Save your Body profile first'); return; }
  const date = $b('bc-date').value;
  if (!date || date > todayStr()) { showToast('Pick a date, not in the future'); return; }
  const c = {};
  for (const k of BODY_CI_FIELDS) { const v = parseFloat($b(`bc-${k}`).value); if (v > 0) c[k] = v; }
  if (!c.weight || !c.waist || !c.neck || !c.chest || !c.arm || !c.thigh) { showToast('Enter weight, waist, neck, chest, upper arm and thigh'); return; }
  if (prof.sex === 'female' && !c.hip) { showToast('Enter hips too (used for the female body-fat formula)'); return; }
  const bf = bodyNavyBF(c, prof);
  if (bf == null) { showToast('Check waist and neck: the waist must be bigger than the neck'); return; }

  const btn = $b('bc-save'), status = $b('bc-status');
  btn.disabled = true;
  c.photos = { ...(bodyState.data.checkins[date]?.photos || {}) };
  try {
    for (const pose of BODY_POSES) {
      const file = $b(`bc-${pose}`).files?.[0];
      if (!file) continue;
      status.textContent = `Preparing the ${pose} photo…`;
      const { dataUrl, canvas } = await bodyPrepImage(file);
      status.textContent = `Finding your body outline in the ${pose} photo (the first time downloads about 6 MB)…`;
      let sil = null;
      try { sil = await bodyOutline(canvas); } catch (e) { console.error('Outline failed', e); }
      if (!sil) showToast(`Couldn't trace the ${pose} photo, so a standard shape is used`, 4000);
      status.textContent = `Saving the ${pose} photo…`;
      const id = `bodyphoto_${date}_${pose}`;
      await bodyRef(id).set(sil ? { img: dataUrl, sil } : { img: dataUrl });
      bodyForget(id);
      delete bodyState.generic[`${date}_${pose}`];
      c.photos[pose] = true;
    }
    status.textContent = 'Saving…';
    await bodySetField('checkins', date, c);
    // Add the weight to the weight log, unless that date has one already
    if (!state.weightEntries[date]) {
      await summaryWeightRef().set({ entries: { [date]: c.weight } }, { merge: true });
      state.weightEntries[date] = c.weight;
      renderWeightSection();
    }
    BODY_POSES.forEach(p => { $b(`bc-${p}`).value = ''; });
    showToast(`Check-in saved · body fat ≈ ${bf.toFixed(1)}%`);
    bodyCheckinDateChanged();
    bodyRenderCheckinTable();
    bodyRenderPhotoRefs();
  } catch (e) {
    console.error('Check-in save failed', e);
    showToast('Could not save the check-in, try again');
  } finally {
    btn.disabled = false;
    status.textContent = '';
  }
}

async function bodyDeleteCheckin(date) {
  if (!confirm(`Delete the check-in of ${formatDate(date)} and its photos? The weight log keeps its entry.`)) return;
  try {
    await bodySetField('checkins', date, undefined);
    await Promise.all(BODY_POSES.map(p => bodyRef(`bodyphoto_${date}_${p}`).delete()));
    BODY_POSES.forEach(p => bodyForget(`bodyphoto_${date}_${p}`));
    showToast('Check-in deleted');
    bodyCheckinDateChanged();
    bodyRenderCheckinTable();
    bodyRenderPhotoRefs();
  } catch (e) {
    console.error('Check-in delete failed', e);
    showToast('Could not delete, try again');
  }
}
