// Which data the UI runs on, chosen at build/dev time:
//   VITE_DATA_SOURCE=sql  (default) -> live SQL Server through the Node API in ./server
//   VITE_DATA_SOURCE=mock           -> local mock data (src/mocks), stored in this browser only
// The offline preview (scripts/build-offline.cjs) is always built with mock data.
const env: Record<string, string | undefined> =
  (import.meta as unknown as {env?: Record<string, string | undefined>}).env || {};

export type DataSource = 'sql' | 'mock';
export const DATA_SOURCE: DataSource = String(env.VITE_DATA_SOURCE || 'sql').trim().toLowerCase() === 'mock' ? 'mock' : 'sql';
export const IS_MOCK = DATA_SOURCE === 'mock';
export const API_BASE = env.VITE_API_BASE_URL || '/api';

// Wording that only makes sense on mock data. On the real database the second text (default: nothing) is shown.
export const mockOnly = (mockText: string, realText = '') => (IS_MOCK ? mockText : realText);

export const sourceLabel = IS_MOCK ? 'DỮ LIỆU GIẢ LẬP' : 'SQL SERVER';
export const mockNotice = 'Bạn đang xem dữ liệu giả lập: tên người, số tiền và giao dịch đều là dữ liệu mẫu, không phải dữ liệu thật. Mọi thay đổi chỉ lưu trong trình duyệt này.';
