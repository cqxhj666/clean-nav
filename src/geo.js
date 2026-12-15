// 坐标系工具：高德使用 GCJ-02，iOS 定位返回 WGS-84，需转换后再比较/调用

const PI = Math.PI;
const A = 6378245.0;
const EE = 0.00669342162296594323;

function outOfChina(lng, lat) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

/** WGS-84 -> GCJ-02，输入输出均为 [lng, lat] */
export function wgs84ToGcj02(lng, lat) {
  if (outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return [lng + dLng, lat + dLat];
}

/** 两点球面距离（米），输入 [lng, lat] */
export function distance(a, b) {
  const R = 6371000;
  const toRad = (d) => (d * PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** "lng,lat" 或数组 -> [lng, lat]；非法返回 null */
export function parseLocation(loc) {
  if (!loc) return null;
  if (Array.isArray(loc)) {
    const p = [Number(loc[0]), Number(loc[1])];
    return Number.isFinite(p[0]) && Number.isFinite(p[1]) ? p : null;
  }
  const parts = String(loc).split(',');
  if (parts.length < 2) return null;
  const lng = Number(parts[0]);
  const lat = Number(parts[1]);
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
}

/** "lng,lat;lng,lat" -> [[lng,lat], ...] */
export function parsePolyline(str) {
  if (!str) return [];
  return String(str)
    .split(';')
    .map(parseLocation)
    .filter(Boolean);
}

export function formatDistance(m) {
  if (!Number.isFinite(m)) return '--';
  if (m >= 1000) return (m / 1000).toFixed(1) + ' 公里';
  return Math.round(m) + ' 米';
}

export function formatDuration(sec) {
  if (!Number.isFinite(sec)) return '--';
  const min = Math.round(sec / 60);
  if (min >= 60) return Math.floor(min / 60) + ' 小时 ' + (min % 60) + ' 分';
  return min + ' 分钟';
}
