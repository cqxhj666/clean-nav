// 动态加载高德 JS API 2.0（地图显示用，可选）
let loadingPromise = null;

export function loadAMap(key, secret) {
  if (window.AMap) return Promise.resolve(window.AMap);
  if (loadingPromise) return loadingPromise;
  loadingPromise = new Promise((resolve, reject) => {
    window._AMapSecurityConfig = { securityJsCode: secret || '' };
    const s = document.createElement('script');
    s.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(key);
    s.async = true;
    const timer = setTimeout(() => {
      loadingPromise = null;
      reject(new Error('高德地图脚本加载超时'));
    }, 15000);
    s.onload = () => {
      clearTimeout(timer);
      if (window.AMap) resolve(window.AMap);
      else {
        loadingPromise = null;
        reject(new Error('高德地图脚本加载失败'));
      }
    };
    s.onerror = () => {
      clearTimeout(timer);
      loadingPromise = null;
      reject(new Error('高德地图脚本加载失败'));
    };
    document.head.appendChild(s);
  });
  return loadingPromise;
}
