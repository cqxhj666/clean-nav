// 高德 Web 服务 API 封装（需要「Web服务」类型的 key）
import { parseLocation, parsePolyline } from './geo.js';

let cfg = { webKey: '', city: '' };

export function configureAmap(settings) {
  cfg = { webKey: settings.webKey || '', city: settings.city || '' };
}

async function request(path, params) {
  if (!cfg.webKey) throw new Error('请先在设置中填写高德 Web 服务 key');
  const url = new URL('https://restapi.amap.com' + path);
  url.searchParams.set('key', cfg.webKey);
  url.searchParams.set('output', 'JSON');
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  let res;
  try {
    res = await fetch(url.toString());
  } catch (e) {
    throw new Error('网络请求失败：' + e.message);
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new Error('高德返回了无法解析的内容');
  if (data.status !== '1') throw new Error(data.info || '高德接口返回错误');
  return data;
}

/** 输入提示，返回 [{ name, address, location:[lng,lat]|null, adcode, district }] */
export async function inputTips(keywords, city) {
  const data = await request('/v3/assistant/inputtips', {
    keywords,
    city: city || cfg.city,
    datatype: 'all',
  });
  const tips = data.tips || [];
  return tips
    .map((t) => ({
      name: t.name,
      address: [t.district, t.address].filter(Boolean).join(' '),
      location: parseLocation(t.location),
      adcode: t.adcode,
      district: t.district || '',
    }))
    .filter((t) => t.name);
}

/** 地理编码：地址 -> [lng,lat] 及格式化地址 */
export async function geocode(address, city) {
  const data = await request('/v3/geocode/geo', { address, city: city || cfg.city });
  const g = (data.geocodes || [])[0];
  if (!g) throw new Error('没有找到这个地址');
  return {
    name: g.formatted_address || address,
    location: parseLocation(g.location),
    city: g.city || '',
    citycode: g.citycode || '',
  };
}

/** 逆地理编码：返回 { address, city, citycode } */
export async function regeocode(lng, lat) {
  const data = await request('/v3/geocode/regeo', {
    location: `${lng.toFixed(6)},${lat.toFixed(6)}`,
    extensions: 'base',
  });
  const r = data.regeocode || {};
  const c = r.addressComponent || {};
  const poi = (r.pois && r.pois[0] && r.pois[0].name) || '';
  const street = (c.streetNumber && c.streetNumber.street) || '';
  const number = (c.streetNumber && c.streetNumber.number) || '';
  const city = (typeof c.city === 'string' && c.city) || (typeof c.province === 'string' ? c.province : '') || '';
  return {
    address: r.formatted_address || '',
    poi,
    city,
    citycode: c.citycode || '',
    adcode: c.adcode || '',
    street: street + number,
  };
}

/** 公交路径规划（含步行/公交/地铁段） */
export async function transitRoute(origin, destination, city, cityd) {
  const data = await request('/v3/direction/transit/integrated', {
    origin: `${origin[0].toFixed(6)},${origin[1].toFixed(6)}`,
    destination: `${destination[0].toFixed(6)},${destination[1].toFixed(6)}`,
    city: city || cfg.city,
    cityd: cityd || city || cfg.city,
    strategy: 0,
    nightflag: 0,
  });
  const transits = (data.route && data.route.transits) || [];
  return transits.map((t) => ({
    cost: Number(t.duration) || 0, // 总耗时（秒）
    fee:
      t.cost !== undefined && t.cost !== null && t.cost !== ''
        ? Number(t.cost)
        : null, // 票价（元）
    distance: Number(t.distance) || 0,
    walkingDistance: Number(t.walking_distance) || 0,
    segments: t.segments || [],
  }));
}

/** 驾车路径规划 */
export async function drivingRoute(origin, destination) {
  const data = await request('/v3/direction/driving', {
    origin: `${origin[0].toFixed(6)},${origin[1].toFixed(6)}`,
    destination: `${destination[0].toFixed(6)},${destination[1].toFixed(6)}`,
    extensions: 'base',
    strategy: 0,
  });
  const paths = (data.route && data.route.paths) || [];
  return paths.map((p) => ({
    cost: Number(p.duration) || 0,
    distance: Number(p.distance) || 0,
    tolls: Number(p.tolls) || 0,
    steps: (p.steps || []).map((s) => ({
      instruction: s.instruction || '',
      road: s.road || '',
      distance: Number(s.distance) || 0,
      duration: Number(s.duration) || 0,
      polyline: parsePolyline(s.polyline),
    })),
  }));
}

/** 步行路径规划 */
export async function walkingRoute(origin, destination) {
  const data = await request('/v3/direction/walking', {
    origin: `${origin[0].toFixed(6)},${origin[1].toFixed(6)}`,
    destination: `${destination[0].toFixed(6)},${destination[1].toFixed(6)}`,
  });
  const paths = (data.route && data.route.paths) || [];
  return paths.map((p) => ({
    cost: Number(p.duration) || 0,
    distance: Number(p.distance) || 0,
    steps: (p.steps || []).map((s) => ({
      instruction: s.instruction || '',
      road: s.road || '',
      distance: Number(s.distance) || 0,
      duration: Number(s.duration) || 0,
      polyline: parsePolyline(s.polyline),
    })),
  }));
}

/** 静态地图 URL（JS API 不可用时的降级显示） */
export function staticMapUrl(webKey, center, zoom, polylines, markers) {
  const params = new URLSearchParams();
  params.set('key', webKey);
  params.set('location', `${center[0].toFixed(6)},${center[1].toFixed(6)}`);
  params.set('zoom', String(zoom || 14));
  params.set('size', '512*400');
  params.set('scale', '2');
  if (markers && markers.length) {
    const ms = markers
      .slice(0, 10)
      .map((m) => `mid,0x2563eb,A:${m[0].toFixed(6)},${m[1].toFixed(6)}`)
      .join('|');
    params.set('markers', ms);
  }
  if (polylines && polylines.length) {
    const path = polylines
      .flat()
      .filter((_, i, arr) => i === 0 || i === arr.length - 1 || i % 20 === 0)
      .map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`)
      .join(';');
    params.set('paths', `6,0x2563eb,0.9,:${path}`);
  }
  return 'https://restapi.amap.com/v3/staticmap?' + params.toString();
}
