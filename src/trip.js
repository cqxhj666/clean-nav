// 行程引擎：把高德规划结果转成可执行的「段」，根据定位/时间推进并产提醒事件
import { distance, parseLocation, parsePolyline } from './geo.js';

/** 公交方案 -> stages 数组 */
export function buildTransitStages(plan) {
  const stages = [];
  for (const seg of plan.segments || []) {
    if (seg.walking && Number(seg.walking.distance) > 0) {
      const st = (seg.walking.steps || [])[0];
      stages.push({
        kind: 'walk',
        distance: Number(seg.walking.distance) || 0,
        duration: Number(seg.walking.duration) || 0,
        instruction: (st && st.instruction) || '步行',
        polyline: parsePolyline(st && st.polyline),
      });
    }
    if (seg.bus && seg.bus.buslines && seg.bus.buslines.length) {
      const bl = seg.bus.buslines[0];
      const isSubway = /地铁|轨道|轻轨|磁浮/.test((bl.type || '') + (bl.name || ''));
      const stops = [];
      const dep = bl.departure_stop;
      const arr = bl.arrival_stop;
      if (dep && dep.location) {
        stops.push({ name: dep.name, loc: parseLocation(dep.location), isDep: true });
      }
      for (const v of bl.via_stops || []) {
        if (v && v.location) stops.push({ name: v.name, loc: parseLocation(v.location) });
      }
      if (arr && arr.location) {
        stops.push({ name: arr.name, loc: parseLocation(arr.location), isArr: true });
      }
      stages.push({
        kind: isSubway ? 'subway' : 'bus',
        name: bl.name,
        type: bl.type || '',
        departure: dep && dep.location ? { name: dep.name, loc: parseLocation(dep.location) } : null,
        arrival: arr && arr.location ? { name: arr.name, loc: parseLocation(arr.location) } : null,
        stops,
        duration: Number(bl.duration) || 0,
        distance: Number(bl.distance) || 0,
        polyline: parsePolyline(bl.polyline),
      });
    }
  }
  return stages;
}

/** 驾车/步行方案 -> steps 数组 */
export function buildRoadStages(plan, mode) {
  return (plan.steps || []).map((s) => ({
    kind: mode,
    instruction: s.instruction || '继续前行',
    road: s.road || '',
    distance: s.distance || 0,
    duration: s.duration || 0,
    polyline: s.polyline || [],
    end: s.polyline && s.polyline.length ? s.polyline[s.polyline.length - 1] : null,
  }));
}

export function routePolyline(stages) {
  const pts = [];
  for (const s of stages) {
    if (s.polyline && s.polyline.length) pts.push(...s.polyline);
  }
  return pts;
}

export function createTrip(plan, mode, destination) {
  let stages;
  if (mode === 'transit') {
    stages = buildTransitStages(plan);
    // 补全步行段终点：下一段的出发站，或最终目的地
    for (let i = 0; i < stages.length; i++) {
      if (stages[i].kind === 'walk') {
        let end = null;
        for (let j = i + 1; j < stages.length; j++) {
          if (stages[j].departure && stages[j].departure.loc) {
            end = stages[j].departure.loc;
            break;
          }
          if (stages[j].kind === 'walk' && stages[j].end) {
            end = stages[j].end;
            break;
          }
        }
        stages[i].end = end || destination || null;
      }
      if ((stages[i].kind === 'bus' || stages[i].kind === 'subway') && stages[i].arrival) {
        stages[i].end = stages[i].arrival.loc;
      }
    }
  } else {
    stages = buildRoadStages(plan, mode);
  }
  const now = Date.now();
  return {
    mode,
    plan,
    stages,
    destination: destination || null,
    stageIndex: 0,
    stepIndex: 0,
    startedAt: now,
    stageEnteredAt: now,
    remindedStage: -1,
    finished: stages.length === 0,
    lastLoc: null,
    lastFixAt: 0,
    progress: null,
  };
}

/** 地铁段站间时间（秒）：用高德返回的整段耗时 / 站数，兜底 150 秒 */
export function subwayInterval(stage) {
  const total = Math.max(1, (stage.stops || []).length - 1);
  const interval = stage.duration > 0 ? stage.duration / total : 150;
  return Math.max(45, interval);
}

/** 生成到站事件；调用前 trip.stageIndex 已 ++，trip.stages[trip.stageIndex] 即下一段 */
function buildArriveEvent(trip, arrivalName) {
  const next = trip.stages[trip.stageIndex];
  let body = `已到达 ${arrivalName}`;
  let speak = `已到达${arrivalName}`;
  let transfer = false;
  if (!next) {
    speak = `已到达${arrivalName}，行程结束`;
  } else if (next.kind === 'bus' || next.kind === 'subway') {
    transfer = true;
    body = `已到达 ${arrivalName}，请换乘 ${next.name}${next.departure ? '（' + next.departure.name + ' 上车）' : ''}`;
    speak = `已到达${arrivalName}，请换乘${next.name}`;
  } else if (next.kind === 'walk') {
    let nn = null;
    for (let j = trip.stageIndex + 1; j < trip.stages.length; j++) {
      const s = trip.stages[j];
      if (s.kind === 'bus' || s.kind === 'subway') {
        nn = s;
        break;
      }
    }
    if (nn) {
      transfer = true;
      body = `已到达 ${arrivalName}，步行至 ${nn.departure ? nn.departure.name : '换乘站'} 换乘 ${nn.name}`;
      speak = `已到达${arrivalName}，请步行至${nn.departure ? nn.departure.name : '换乘站'}换乘${nn.name}`;
    } else {
      body = `已到达 ${arrivalName}，请步行至目的地`;
      speak = `已到达${arrivalName}，请步行至目的地`;
    }
  }
  return { type: 'arrive', title: transfer ? '换乘提示' : '到站', body, speak, next, transfer };
}

/** 找到当前段之后第一个公交/地铁段（换乘目标） */
function findNextTransfer(trip) {
  for (let j = trip.stageIndex + 1; j < trip.stages.length; j++) {
    const s = trip.stages[j];
    if (s.kind === 'bus' || s.kind === 'subway') {
      return { name: s.name, from: s.departure ? s.departure.name : '', kind: s.kind };
    }
  }
  return null;
}

function pushDone(trip, events) {
  trip.finished = true;
  events.push({ type: 'done', title: '行程结束', body: '已到达目的地', speak: '已到达目的地' });
}

/** 收到新定位时调用（loc 为 GCJ-02 [lng, lat]） */
export function updateTrip(trip, loc, settings) {
  const events = [];
  if (trip.finished) return events;
  trip.lastLoc = loc;
  trip.lastFixAt = Date.now();
  if (trip.mode === 'transit') return updateTransit(trip, loc, settings, events);
  return updateRoad(trip, loc, settings, events);
}

function updateTransit(trip, loc, settings, events) {
  let guard = 0;
  while (trip.stageIndex < trip.stages.length && guard++ < 20) {
    const stage = trip.stages[trip.stageIndex];
    if (!stage) break;

    if (stage.kind === 'walk') {
      const end = stage.end;
      const d = end ? distance(loc, end) : 0;
      const next = trip.stages[trip.stageIndex + 1];
      trip.progress = {
        kind: 'walk',
        title: next && next.departure ? `步行至 ${next.departure.name}` : '步行至目的地',
        nextStop: next && next.departure ? next.departure.name : '',
        remainStops: 0,
        remainDist: d,
        instruction: stage.instruction,
      };
      if (d < 100) {
        trip.stageIndex++;
        trip.stageEnteredAt = Date.now();
        events.push({ type: 'advance', stageIndex: trip.stageIndex });
        continue;
      }
      return events;
    }

    const stops = stage.stops || [];
    if (!stops.length) {
      trip.stageIndex++;
      trip.stageEnteredAt = Date.now();
      continue;
    }
    const arrival = stops[stops.length - 1];
    let nearest = 0;
    let nd = Infinity;
    for (let i = 0; i < stops.length; i++) {
      const d = distance(loc, stops[i].loc);
      if (d < nd) {
        nd = d;
        nearest = i;
      }
    }
    const dArr = distance(loc, arrival.loc);
    const remainStops = Math.max(0, stops.length - 1 - nearest);
    const nextIdx = Math.min(nearest + 1, stops.length - 1);
    const isSubway = stage.kind === 'subway';

    trip.progress = {
      kind: stage.kind,
      title: `${stage.name} · 下一站 ${stops[nextIdx].name}`,
      nextStop: stops[nextIdx].name,
      targetStop: arrival.name,
      remainStops,
      remainDist: dArr,
      stageName: stage.name,
      stopCount: stops.length - 1,
      nextTransfer: findNextTransfer(trip),
    };

    const threshold = settings.remindDistance || 500;
    // 已经贴到站台（<120m）就直接走到站逻辑，避免发出"还有 0 米"的提醒
    if (dArr >= 120 && dArr < threshold && trip.remindedStage !== trip.stageIndex) {
      trip.remindedStage = trip.stageIndex;
      events.push({
        type: 'remind',
        title: '准备下车',
        body: `下一站 ${arrival.name}，还有约 ${Math.round(dArr)} 米`,
        speak: `下一站，${arrival.name}，请准备下车`,
      });
    }

    let arrived = dArr < 120;
    if (isSubway) {
      // 地铁：计时兜底（进入地铁段后按站间时间估算）
      const interval = subwayInterval(stage);
      const elapsed = (Date.now() - trip.stageEnteredAt) / 1000;
      const remainByTime = Math.max(0, stops.length - 1 - Math.floor(elapsed / interval));
      if (remainByTime <= 0) arrived = true;
    }

    if (arrived) {
      trip.stageIndex++;
      trip.stageEnteredAt = Date.now();
      const ev = buildArriveEvent(trip, arrival.name);
      events.push(ev);
      if (!ev.next) {
        pushDone(trip, events);
        return events;
      }
      continue;
    }
    return events;
  }
  if (trip.stageIndex >= trip.stages.length && !trip.finished) pushDone(trip, events);
  return events;
}

function updateRoad(trip, loc, settings, events) {
  const stages = trip.stages;
  const dest = trip.destination;
  const dDest = dest ? distance(loc, dest) : Infinity;
  let step = stages[trip.stepIndex];
  let guard = 0;
  while (step && step.end && distance(loc, step.end) < 40 && guard++ < 30) {
    trip.stepIndex++;
    step = stages[trip.stepIndex];
    if (step && step.instruction) {
      events.push({ type: 'step', title: '路线指引', body: step.instruction, speak: step.instruction });
    }
  }
  if (!step) step = stages[stages.length - 1];
  trip.progress = {
    kind: trip.mode,
    title: step ? step.instruction : '继续前行',
    instruction: step ? step.instruction : '',
    nextStop: '',
    remainStops: 0,
    remainDist: dDest,
  };
  if (dDest < 80 && !trip.finished) {
    pushDone(trip, events);
  }
  return events;
}

/** 定时器调用：只处理地铁段在无 GPS 时的按时间推进与提醒 */
export function tickTrip(trip, settings) {
  const events = [];
  if (trip.finished || trip.mode !== 'transit') return events;
  const stage = trip.stages[trip.stageIndex];
  if (!stage || stage.kind !== 'subway') return events;
  const stops = stage.stops || [];
  if (!stops.length) return events;
  const arrival = stops[stops.length - 1];
  const gpsFresh = trip.lastLoc && Date.now() - trip.lastFixAt < 45000;
  const interval = subwayInterval(stage);
  const elapsed = (Date.now() - trip.stageEnteredAt) / 1000;
  const total = stops.length - 1;
  const passed = Math.floor(elapsed / interval);
  const remainByTime = Math.max(0, total - passed);
  const etaSec = Math.max(0, remainByTime * interval - (elapsed % interval));

  if (trip.progress) {
    trip.progress.subwayEta = { interval, remainByTime, etaSec, byTime: true };
    trip.progress.remainStops = remainByTime;
  }

  if (!gpsFresh) {
    if (remainByTime <= 1 && trip.remindedStage !== trip.stageIndex) {
      trip.remindedStage = trip.stageIndex;
      events.push({
        type: 'remind',
        title: '准备下车',
        body: `下一站 ${arrival.name}（按运行时间估算）`,
        speak: `下一站，${arrival.name}，请准备下车`,
      });
    }
    if (remainByTime <= 0) {
      trip.stageIndex++;
      trip.stageEnteredAt = Date.now();
      const ev = buildArriveEvent(trip, arrival.name);
      ev.body = ev.body + '（按运行时间估算）';
      events.push(ev);
      if (!ev.next) pushDone(trip, events);
    }
  }
  return events;
}

/** 手动推进到下一段（GPS 丢失时的兜底按钮） */
export function advanceManually(trip) {
  const events = [];
  if (trip.finished) return events;
  const cur = trip.stages[trip.stageIndex];
  const next = trip.stages[trip.stageIndex + 1];
  trip.stageIndex++;
  trip.stepIndex = trip.stageIndex;
  trip.stageEnteredAt = Date.now();
  events.push({
    type: 'advance',
    title: '已推进',
    body: cur ? `离开 ${cur.name || '当前段'}` : '',
    speak: '',
    next,
  });
  if (!next) pushDone(trip, events);
  return events;
}
