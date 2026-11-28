저장소 루트에서 Node.js, Python Playwright와 Chromium으로 실행합니다. 예약 화면은 로컬 응답으로 대체하고, 실제 캐치테이블로 요청을 전송하지 않습니다.

```sh
node --test tests/*.test.cjs
export CHROMIUM_EXECUTABLE=/usr/bin/chromium
python3 tests/dom_guards.py
python3 tests/regression.py
python3 tests/candidates.py
python3 tests/benchmark.py
```

기본 브라우저 테스트는 Chromium에서 실제 확장 스크립트를 실행하고 확장의 메시지 전달과 세션 저장소를 모의합니다. 후보 테스트는 클릭한 날짜·인원·좌석·확정 순서와 횟수를 확인합니다. 벤치마크는 지정 시각부터 첫 동작·시간 선택·확정 클릭까지의 시간을 출력합니다. 늦게 표시되는 시간 버튼은 표시부터 클릭까지의 지연도 따로 출력합니다.

압축 해제 확장을 설치할 수 있는 별도 Chromium이 있다면 `TEST_FULL_CHROME=/path/to/chromium python3 tests/candidates.py` 및 같은 방법으로 `tests/benchmark.py`를 실행해 실제 확장 모드를 검사할 수 있습니다. 현재 클라우드의 관리형 Chromium은 확장 설치를 제한합니다. `reference-timings-1.1.0.json`은 이전 버전에서 전달받은 비교 자료입니다.
