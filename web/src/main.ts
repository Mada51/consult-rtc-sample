import { parsePageParams } from './params';

// 주소의 쿼리로 입장 폼을 미리 채운다. 통화 연결은 다음 커밋에서 붙인다.
const params = parsePageParams(window.location.search);

const roomInput = document.querySelector<HTMLInputElement>('#room-input');
const roleSelect = document.querySelector<HTMLSelectElement>('#role-select');
const relayMode = document.querySelector<HTMLElement>('#relay-mode');

if (roomInput !== null && params.room !== undefined) roomInput.value = params.room;
if (roleSelect !== null && params.role !== undefined) roleSelect.value = params.role;
if (relayMode !== null) relayMode.textContent = params.relay ? 'relay' : 'auto';
