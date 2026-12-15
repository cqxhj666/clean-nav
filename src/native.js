// Capacitor 原生能力封装（Web 端自动降级）
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Haptics, NotificationType } from '@capacitor/haptics';

const BackgroundGeolocation = registerPlugin('BackgroundGeolocation');
const isNative = Capacitor.isNativePlatform();

export function isNativePlatform() {
  return isNative;
}

export async function requestPermissions() {
  if (!isNative) return;
  try {
    await Geolocation.requestPermissions();
  } catch (e) {
    console.warn('定位权限请求失败', e);
  }
  try {
    const p = await LocalNotifications.checkPermissions();
    if (p.display !== 'granted') await LocalNotifications.requestPermissions();
  } catch (e) {
    console.warn('通知权限请求失败', e);
  }
}

/** 获取一次当前位置，返回 WGS-84 原始坐标 { lng, lat, acc } */
export async function getCurrentPosition() {
  if (isNative) {
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 3000,
    });
    return { lng: pos.coords.longitude, lat: pos.coords.latitude, acc: pos.coords.accuracy };
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('当前环境不支持定位'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lng: p.coords.longitude, lat: p.coords.latitude, acc: p.coords.accuracy }),
      (e) => reject(new Error(e.message || '定位失败')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 3000 }
    );
  });
}

/** 开始持续定位（原生走后台定位插件，Web 走 watchPosition） */
export async function startTracking(onLocation, onError) {
  if (isNative) {
    const id = await BackgroundGeolocation.addWatcher(
      {
        backgroundMessage: '正在监控到站，请把定位权限设为「始终允许」',
        backgroundTitle: 'CleanNav 行程进行中',
        requestPermissions: true,
        stale: false,
        distanceFilter: 8,
      },
      (location, error) => {
        if (error) {
          if (onError) onError(error);
          return;
        }
        if (!location) return;
        onLocation({
          lng: location.longitude,
          lat: location.latitude,
          acc: location.accuracy,
          ts: location.time || Date.now(),
        });
      }
    );
    return { kind: 'native', id };
  }
  const wid = navigator.geolocation.watchPosition(
    (p) =>
      onLocation({
        lng: p.coords.longitude,
        lat: p.coords.latitude,
        acc: p.coords.accuracy,
        ts: p.timestamp,
      }),
    (e) => onError && onError(new Error(e.message || '定位失败')),
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 }
  );
  return { kind: 'web', id: wid };
}

export async function stopTracking(handle) {
  if (!handle) return;
  try {
    if (handle.kind === 'native') {
      await BackgroundGeolocation.removeWatcher({ id: handle.id });
    } else {
      navigator.geolocation.clearWatch(handle.id);
    }
  } catch (e) {
    console.warn('停止定位失败', e);
  }
}

let notifSeq = 100;

export async function notify(title, body) {
  if (isNative) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') await LocalNotifications.requestPermissions();
      await LocalNotifications.schedule({
        notifications: [
          {
            id: ++notifSeq,
            title,
            body,
            sound: 'default',
            schedule: { at: new Date(Date.now() + 200) },
          },
        ],
      });
      return;
    } catch (e) {
      console.warn('本地通知失败', e);
    }
  }
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body });
    }
  } catch (e) {
    /* ignore */
  }
}

export async function vibrate() {
  if (isNative) {
    try {
      await Haptics.notification({ type: NotificationType.SUCCESS });
      return;
    } catch (e) {
      /* ignore */
    }
  }
  try {
    if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  } catch (e) {
    /* ignore */
  }
}

export function speak(text) {
  try {
    if (!text || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 1.05;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  } catch (e) {
    /* ignore */
  }
}
