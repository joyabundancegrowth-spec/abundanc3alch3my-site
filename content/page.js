'use strict';
const $ = selector => document.querySelector(selector);
const tabs = [...document.querySelectorAll('[role="tab"]')];
document.querySelectorAll('video').forEach(video => {
  const button = video.parentElement.querySelector('button');
  const playLabel = button.textContent;
  function mediaError() {
    button.textContent = 'Use video controls';
  }
  video.querySelector('source')?.addEventListener('error', mediaError);
  video.addEventListener('error', mediaError);
  video.onplay = () => {button.textContent = 'Pause';};
  video.onpause = () => {if (!video.error) button.textContent = playLabel;};
  button.onclick = () => {
    if (!video.paused) return video.pause();
    video.scrollIntoView({block:'nearest'});
    video.play().catch(error => {
      if (error.name !== 'AbortError') mediaError();
    });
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
