import { CallSession } from './call';
import { parsePageParams, signalingUrl } from './params';
import { isRole, isValidRoomId } from './protocol';
import { reportFileName } from './stats';
import { StatsCollector } from './statsCollector';
import { Ui } from './ui';

declare global {
  interface Window {
    /** E2E와 디버깅용. 현재 RTCPeerConnection을 직접 들여다볼 수 있게 한다. */
    __consult: { pc: RTCPeerConnection | null };
  }
}

const params = parsePageParams(window.location.search);
const ui = new Ui();
const collector = new StatsCollector((sampleCount) => ui.setStatsAvailable(sampleCount > 0));
let session: CallSession | undefined;

window.__consult = { pc: null };

if (params.room !== undefined) ui.roomInput.value = params.room;
if (params.role !== undefined) ui.roleSelect.value = params.role;
ui.setRelayMode(params.relay);
ui.setSignalingState('idle');
ui.setConnectionStates(null);

function join(): void {
  const roomId = ui.roomInput.value.trim();
  const role = ui.roleSelect.value;
  if (!isValidRoomId(roomId)) {
    ui.setError('방 이름은 영문자, 숫자, _, -만 1~64자로 적는다');
    return;
  }
  if (!isRole(role)) return;

  ui.setError(null);
  // 앞선 통화의 측정값은 여기서 지운다. 퇴장한 뒤에도 다시 입장하기 전까지는 내려받을 수 있다.
  collector.start({ roomId, role, relay: params.relay });
  const current = new CallSession(
    {
      roomId,
      role,
      relay: params.relay,
      signalingUrl: signalingUrl(window.location),
      configUrl: '/config',
    },
    {
      onSignalingState: (state) => {
        ui.setSignalingState(state);
        if (state === 'idle' && session === current) session = undefined;
      },
      onPeerConnection: (pc) => {
        window.__consult.pc = pc;
        ui.setConnectionStates(pc);
        // 연결이 바뀌면 새 연결을 따라가고, 없어지면 멈춘다.
        collector.setPeerConnection(pc);
        if (pc === null) return;
        const update = (): void => {
          // 이미 교체된 예전 연결의 이벤트는 화면에 반영하지 않는다.
          if (window.__consult.pc === pc) ui.setConnectionStates(pc);
        };
        pc.addEventListener('connectionstatechange', update);
        pc.addEventListener('iceconnectionstatechange', update);
      },
      onLocalStream: (stream) => ui.setLocalStream(stream),
      onRemoteStream: (stream) => ui.setRemoteStream(stream),
      onError: (message) => ui.setError(message),
    },
  );
  session = current;
  void current.start();
}

ui.form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (session === undefined) join();
});

ui.leaveButton.addEventListener('click', () => session?.stop());

ui.statsDownloadButton.addEventListener('click', () => {
  const report = collector.report();
  if (report !== null) ui.downloadJson(reportFileName(report), report);
});

// 탭을 닫으면 상대가 바로 알 수 있게 먼저 퇴장한다.
window.addEventListener('pagehide', () => session?.stop());
