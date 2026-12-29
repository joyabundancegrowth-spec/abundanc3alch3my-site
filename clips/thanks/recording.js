'use strict';
(() => {
  const endpoint = 'https://hello.brandonhuston.com/api/clips';
  const token = new URLSearchParams(location.hash.slice(1)).get('order');
  const $ = id => document.getElementById(id);
  const upload = $('upload');
  const recovery = $('recovery');
  const status = $('status');
  const video = $('video');
  const send = upload.querySelector('button');
  const fileTypes = ['mp4','mov','m4v','webm','mkv'];
  let maxBytes;
  let order;
  let busy = false;

  function show(id, notice = '') {
    for (const section of ['recover','requested','monthly','upload','received','fallback']) {
      $(section).hidden = section !== id;
    }
    status.textContent = notice;
  }

  function error(form, message) {
    const box = form.querySelector(':scope > .error');
    box.textContent = message;
    box.hidden = !message;
  }

  async function api(data) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify(data), credentials: 'omit', cache: 'no-store',
        redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal
      });
      const result = await response.json();
      if (!response.ok || result?.ok !== true) throw new Error('Order request failed');
      return result;
    } finally {
      clearTimeout(timeout);
    }
  }

  recovery.addEventListener('submit', async event => {
    event.preventDefault();
    const button = recovery.querySelector('button');
    if (button.disabled || !recovery.reportValidity()) return;
    error(recovery, '');
    button.disabled = true;
    button.textContent = 'Requesting link…';
    try {
      await api({action:'recover', email:$('email').value.trim()});
      recovery.reset();
      show('requested');
      $('change').focus();
    } catch {
      error(recovery, 'I couldn’t confirm your request. Check your inbox before trying again, or email me for help.');
    } finally {
      button.disabled = false;
      button.textContent = 'Email my upload link';
    }
  });

  $('change').addEventListener('click', () => {
    show('recover');
    $('email').focus();
  });

  function received(result) {
    if (result.status !== 'received' || !result.order || (order && order !== result.order)) return false;
    upload.reset();
    $('filename').textContent = '';
    $('title').textContent = 'Thanks for sending your video.';
    $('intro').textContent = 'I’ll send your five captioned vertical clips to the email address you used at checkout.';
    $('order').textContent = 'Order ' + result.order;
    $('order').hidden = false;
    $('details').textContent = 'After you review the clips';
    $('delivery').textContent = 'Reply to the delivery email with any changes. You have up to two rounds of revisions. Keep your original recording. Your file is automatically removed from upload storage after 30 days.';
    const due = new Date(result.dueAt);
    if (result.dueAt && Number.isFinite(due.getTime())) {
      const time = document.createElement('time');
      time.dateTime = due.toISOString();
      time.textContent = due.toLocaleString(undefined, {
        weekday:'short', year:'numeric', month:'short', day:'numeric',
        hour:'numeric', minute:'2-digit', timeZoneName:'short'
      });
      $('deadline').replaceChildren('Expect your clips by', time);
    }
    show('received');
    if (busy) {
      $('received').tabIndex = -1;
      $('received').focus();
    }
    return true;
  }

  function sizeLabel(bytes) {
    const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
    let unit = 0;
    while (bytes >= 1000 && unit < units.length - 1) { bytes /= 1000; unit++; }
    return Number(bytes.toFixed(2)) + ' ' + units[unit];
  }

  async function openOrder() {
    show(null, 'Checking your private link…');
    try {
      const result = await api({action:'status', token});
      if (received(result)) return;
      if (!result.order || result.status !== 'waiting' ||
          !Number.isSafeInteger(result.maxBytes) || result.maxBytes < 1) throw new Error('No pending order');
      maxBytes = result.maxBytes;
      order = result.order;
      $('order').textContent = 'Order ' + order;
      $('order').hidden = false;
      $('intro').textContent = 'Choose your original video and tell me who you want to reach. Keep this link private.';
      $('formats').textContent = 'MP4, MOV, M4V, WebM or MKV · Up to ' + sizeLabel(maxBytes);
      show('upload');
    } catch {
      show('recover', 'I couldn’t verify this link. Check your connection and reopen the email, or request a fresh link.');
    }
  }

  function validate() {
    const file = video.files[0];
    let issue = '';
    if (!file) issue = 'Choose a video first.';
    else if (!fileTypes.includes(file.name.split('.').pop().toLowerCase()) || !file.name.includes('.')) {
      issue = 'Please choose an MP4, MOV, M4V, WebM or MKV file.';
    } else if (!file.size) issue = 'This file is empty. Choose your original video.';
    else if (file.size > maxBytes) issue = 'This file is over ' + sizeLabel(maxBytes) + '. Email me for help sharing the original.';
    $('invalid').textContent = issue;
    $('invalid').hidden = !issue;
    video.setAttribute('aria-invalid', String(!!issue));
    return !issue;
  }

  video.addEventListener('change', () => {
    const file = video.files[0];
    $('filename').textContent = file ? file.name + ' · ' + sizeLabel(file.size) + ' · Change' : 'Choose a file';
    error(upload, '');
    send.textContent = 'Send my recording';
    validate();
  });

  function progress(loaded, size) {
    const value = Math.min(100, Math.floor(100 * loaded / size));
    $('percent').textContent = value + '%';
    $('transfer').querySelector('progress').value = value;
  }

  // The server keeps the offset. Nothing from this order is copied into browser storage.
  async function fingerprint(file) {
    const head = await file.slice(0, 1024 * 1024).arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', head));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') + ':' + file.lastModified;
  }

  function part(file, uploadId, offset, end) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', endpoint);
      xhr.responseType = 'json';
      xhr.timeout = 240000;
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.setRequestHeader('Authorization', 'Bearer ' + token);
      xhr.setRequestHeader('X-Upload-Id', uploadId);
      xhr.setRequestHeader('X-Upload-Offset', String(offset));
      xhr.upload.onprogress = event => progress(offset + event.loaded, file.size);
      const retry = () => reject(Object.assign(new Error('Interrupted'), {retry:true}));
      xhr.onerror = xhr.ontimeout = retry;
      xhr.onload = () => {
        if (xhr.status >= 500 || [408, 429].includes(xhr.status)) return retry();
        if (xhr.status < 200 || xhr.status >= 300 ||
            xhr.response?.ok !== true || xhr.response.offset !== end) {
          reject(new Error('Chunk not confirmed'));
          return;
        }
        resolve();
      };
      xhr.send(file.slice(offset, end));
    });
  }

  async function transfer(file, start) {
    const {uploadId, chunkBytes} = start;
    let offset = start.offset;
    if (!uploadId || !Number.isSafeInteger(offset) || offset < 0 || offset > file.size ||
        !Number.isSafeInteger(chunkBytes) || chunkBytes < 1) throw new Error('Invalid upload details');
    progress(offset, file.size);
    while (offset < file.size) {
      const end = Math.min(offset + chunkBytes, file.size);
      for (let attempt = 0; ; attempt++) {
        $('phase').textContent = 'Uploading video…';
        try {
          await part(file, uploadId, offset, end);
          break;
        } catch (failure) {
          if (!failure.retry || attempt >= 2) throw failure;
          $('phase').textContent = 'Connection interrupted. Retrying…';
          progress(offset, file.size);
          await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
        }
      }
      offset = end;
      progress(offset, file.size);
    }
    $('phase').textContent = 'Confirming your recording…';
    if (!received(await api({action:'finish', token, uploadId}))) throw new Error('Unconfirmed');
  }

  upload.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || upload.hidden || !validate() || !upload.reportValidity()) return;
    busy = true;
    send.disabled = true;
    send.textContent = 'Sending…';
    upload.querySelector('fieldset').disabled = true;
    $('transfer').hidden = false;
    $('phase').textContent = 'Preparing your file…';
    progress(0, 1);
    error(upload, '');
    const file = video.files[0];
    try {
      const start = await api({
        action:'start', token, name:file.name, size:file.size, type:file.type,
        audience:$('audience').value.trim(), platforms:$('platforms').value.trim(),
        notes:$('notes').value.trim(), fingerprint:await fingerprint(file)
      });
      await transfer(file, start);
    } catch {
      // A connection can drop after the last byte was saved. Check before offering a retry.
      $('phase').textContent = 'Checking whether your recording arrived…';
      try {
        if (received(await api({action:'status', token}))) return;
      } catch { /* Keep the video and notes available for retry. */ }
      error(upload, 'I couldn’t confirm your upload. Check your connection and try again with the same file to resume. If you close this page, reopen your private link and select that file again.');
      send.textContent = 'Retry upload';
    } finally {
      busy = false;
      send.disabled = false;
      upload.querySelector('fieldset').disabled = false;
      $('transfer').hidden = true;
    }
  });

  window.addEventListener('hashchange', () => location.reload());
  if (token) {
    openOrder();
  } else if (new URLSearchParams(location.search).get('plan') === 'monthly') {
    $('package').textContent = 'Monthly plan';
    $('intro').textContent = 'Use your checkout email to send each new recording.';
    $('delivery').textContent = 'For an active monthly plan, I’ll email you the captioned clips within three days of getting access to each video.';
    show('monthly');
  } else {
    show('recover');
  }
})();
