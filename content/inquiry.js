'use strict';
(() => {
const $ = selector => document.querySelector(selector);
const form = $('#inquiry-form');
const submit = $('button[type=submit]');
const error = $('#error');
const success = $('#success');
const query = new URLSearchParams(location.search);
const source = {};
for (const name of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term']) {
  if (query.has(name)) source[name] = query.get(name).slice(0,200);
}
let submissionId;
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled || !form.reportValidity()) return;
  const input = Object.fromEntries(new FormData(form));
  input.website = input.verification_extra;
  delete input.verification_extra;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(),25000);
  error.hidden = true;
  submit.disabled = true;
  submit.textContent = 'Sending…';
  form.setAttribute('aria-busy','true');
  try {
    submissionId ||= crypto.randomUUID();
    const res = await fetch('https://hello.brandonhuston.com/api/content',{
      method:'POST', headers:{'Content-Type':'application/json'}, credentials:'omit',
      body:JSON.stringify({...input, submissionId, source}), signal:controller.signal
    });
    const data = await res.json();
    if (!res.ok || !data.ok || data.reference !== submissionId) {
      $('#error span').textContent = data.message || 'Please check your details and try again.';
      error.hidden = false;
      return;
    }
    form.reset();
    form.hidden = true;
    success.hidden = false;
    success.focus();
    success.scrollIntoView({block:'center'});
  } catch {
    $('#error span').textContent = 'I couldn’t confirm your message was saved. Your answers are still here. Please try again.';
    error.hidden = false;
  } finally {
    clearTimeout(timer);
    submit.disabled = false;
    submit.textContent = 'Request my quote ↗';
    form.removeAttribute('aria-busy');
  }
});
form.hidden = false;
})();
