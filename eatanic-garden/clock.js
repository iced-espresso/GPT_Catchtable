(() => {
  'use strict';

  const maxOffsetMs = 5 * 60_000;
  let correction = 0;
  let measurement;
  let generation = 0;

  const shopPath = () => location.origin === 'https://app.catchtable.co.kr' &&
    /^\/ct\/shop\/[^/]+\/?$/.test(location.pathname) ? location.pathname : null;

  async function sample(path, initialGeneration) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const start = Date.now();
      const tick = performance.now();
      let response;
      try {
        response = await fetch(location.origin + path, {
          method: 'HEAD',
          cache: 'no-store',
          credentials: 'same-origin',
          redirect: 'error',
          signal: controller.signal,
        });
      } catch {
        throw Error('시각 확인 요청이 실패했습니다. PC 시각을 사용합니다.');
      }
      const elapsed = performance.now() - tick;
      if (path !== shopPath() || generation !== initialGeneration)
        throw Error('매장 화면이 변경되어 시각 보정을 취소했습니다.');
      if (!response.ok || elapsed > 1000 || Math.abs(Date.now() - start - elapsed) > 100)
        throw Error('응답이 불안정해 시각을 확인할 수 없습니다. PC 시각을 사용합니다.');
      const headers = response.headers;
      const age = headers.get('age');
      const cached = ['x-cache', 'x-cache-status', 'cf-cache-status']
        .some(key => /\b(hit|stale|updating)\b/i.test(headers.get(key) || ''));
      if ((age !== null && age.trim() !== '0') || cached)
        throw Error('저장된 응답이어서 시각 보정을 건너뜁니다. PC 시각을 사용합니다.');
      const stamp = headers.get('date');
      const serverSecond = Date.parse(stamp);
      if (!Number.isFinite(serverSecond) || new Date(serverSecond).toUTCString() !== stamp)
        throw Error('응답에서 서버 시각을 읽지 못했습니다. PC 시각을 사용합니다.');

      // HTTP Date normally drops fractional seconds. Its timestamp could have been
      // generated anywhere within the round trip. Use the center of that interval.
      const estimate = Math.round(serverSecond + 500 - (start + elapsed / 2));
      const measurementError = Math.ceil(500 + elapsed / 2);
      if (Math.abs(estimate) > maxOffsetMs)
        throw Error('시계 차이가 5분을 넘습니다. PC의 자동 시각 설정을 확인해 주세요.');
      // Keep a possibly accurate PC clock intact when the sample cannot show a difference.
      correction = Math.abs(estimate) <= measurementError ? 0 : estimate;
      const uncertaintyMs = measurementError + Math.abs(estimate - correction);
      return Object.freeze({ offsetMs: correction, uncertaintyMs });
    } finally {
      clearTimeout(timer);
    }
  }

  globalThis.ReservationClock = Object.freeze({
    now: () => Date.now() + correction,
    get offsetMs() { return correction; },
    measure() {
      const path = shopPath();
      if (!path) return Promise.reject(Error('캐치테이블 매장 화면에서 서버 시각을 확인해 주세요.'));
      if (!measurement) {
        correction = 0;
        measurement = { path, generation, result: sample(path, generation) };
      }
      if (measurement.path !== path || measurement.generation !== generation)
        return Promise.reject(Error('새 매장의 시각을 확인하려면 페이지를 다시 열어 주세요.'));
      return measurement.result;
    },
    restore(offsetMs) {
      generation++;
      correction = Number.isSafeInteger(offsetMs) && Math.abs(offsetMs) <= maxOffsetMs ? offsetMs : 0;
    },
    reset() {
      generation++;
      correction = 0;
    },
  });
})();
