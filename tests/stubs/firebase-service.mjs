/* Stands in for js/firebase-service.js, which imports the Firebase SDK
   over https: URLs the browser resolves and Node does not. Only the one
   function js/storage.js actually calls is implemented, and it records
   what it was handed so tests can count remote writes. */

export const saveCalls = [];

let failWith = null;

export function failNextSaves(error) {
  failWith = error;
}

export function resetFirebaseStub() {
  saveCalls.length = 0;
  failWith = null;
}

export async function saveUserLists(uid, lists) {
  saveCalls.push({ uid, lists });
  if (failWith) throw failWith;
}
