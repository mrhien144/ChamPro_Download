// iOS platform adapter only. No scoring, camera scanning, account or database writes.
function plugins() {
  const cap = globalThis.Capacitor;
  if (cap?.getPlatform?.() !== 'ios') throw Error('Cầu nối iPhone chưa sẵn sàng');
  return cap.Plugins || {};
}
export async function saveIosFile(file, {share = false} = {}) {
  const {Filesystem, Share} = plugins();
  if (!Filesystem?.writeFile || (share && !Share?.share)) throw Error('Không mở được chức năng lưu/chia sẻ của iPhone');
  const name = String(file.name || 'ChamPro-export').replace(/[\\/\u0000-\u001f]/g, '_');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  const saved = await Filesystem.writeFile({path: name, data: btoa(binary), directory: share ? 'CACHE' : 'DOCUMENTS', recursive: true});
  if (!saved?.uri) throw Error('iPhone chưa xác nhận lưu tệp');
  if (share) await Share.share({files: [saved.uri], title: 'ChấmPro'});
  return saved;
}
export function writeIosWorkbook(X, book, name) {
  const bytes = X.write(book, {bookType: 'xlsx', type: 'array'});
  return saveIosFile(new File([bytes], name, {type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
}
export async function shareIosText(data) {
  const {Share} = plugins();
  if (!Share?.share) throw Error('Không mở được bảng chia sẻ iPhone');
  return Share.share({title: data.title || 'ChấmPro', text: data.text || ''});
}
export async function copyIosText(text) {
  const {Clipboard} = plugins();
  if (!Clipboard?.write) throw Error('Không mở được bộ nhớ sao chép iPhone');
  return Clipboard.write({string: text});
}
export async function toggleIosTorch() {
  const {ChamProDevice} = plugins();
  if (!ChamProDevice?.toggleTorch) throw Error('Không mở được đèn camera iPhone');
  return ChamProDevice.toggleTorch();
}
