'use strict';
const $ = selector => document.querySelector(selector);
const tabs = [...document.querySelectorAll('[role="tab"]')];
document.querySelectorAll('video').forEach(video => {
  const button = video.parentElement.querySelector('button');
  const playLabel = button.textContent;
  video.onplay = () => {button.textContent = 'Pause';};
  video.onpause = () => {button.textContent = playLabel;};
  button.onclick = () => {
    if (!video.paused) return video.pause();
    video.scrollIntoView({block:'nearest'});
    video.play().catch(() => {button.textContent = 'Use video controls';});
  };
});
const deck = $('.deck');
const prev = $('.pager button');
const next = $('.pager button:last-child');
function updatePage() {
  if (!deck.clientWidth) return;
  const index = Math.round(deck.scrollLeft / deck.clientWidth);
  const count = deck.children.length;
  prev.disabled = index === 0;
  next.disabled = index >= count - 1;
  const pos = (index + 1) + ' of ' + count;
  if ($('.pager span').textContent !== pos) $('.pager span').textContent = pos;
}
function changeSlide(direction) {
  const index = Math.round(deck.scrollLeft / deck.clientWidth) + direction;
  deck.scrollTo({left:index * deck.clientWidth, behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
}
prev.onclick = () => changeSlide(-1);
next.onclick = () => changeSlide(1);
deck.addEventListener('scroll',updatePage);
window.addEventListener('resize',updatePage);
deck.addEventListener('keydown', e => {
  if (!['ArrowLeft','ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  changeSlide(e.key === 'ArrowRight' ? 1 : -1);
});
function selectTab(button) {
  if (button.getAttribute('aria-selected') === 'true') return;
  document.querySelectorAll('video').forEach(video => video.pause());
  tabs.forEach(tab => {
    const on = tab === button;
    tab.setAttribute('aria-selected',String(on));
    tab.tabIndex = on ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !on;
  });
  updatePage();
}
tabs.forEach((tab,i) => {
  tab.onclick = () => selectTab(tab);
  tab.onkeydown = e => {
    const positions = {ArrowLeft:(i+3)%4, ArrowRight:(i+1)%4, Home:0, End:3};
    if (!Object.hasOwn(positions,e.key)) return;
    e.preventDefault();
    const target = tabs[positions[e.key]];
    selectTab(target);
    target.focus();
  };
});
$('header .cta').addEventListener('click', () => document.querySelectorAll('video').forEach(video => video.pause()));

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
    submit.textContent = 'Send my inquiry ↗';
    form.removeAttribute('aria-busy');
  }
});
form.hidden = false;
