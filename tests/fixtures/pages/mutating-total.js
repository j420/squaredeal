// FICTIONAL page script (main world). The total changes 1 s after load (?delay=<ms> overrides,
// clamped to 100..10000); with ?manual=1 it changes
// only when the test dispatches `sd-fixture-mutate`. A purely cosmetic class toggle runs every
// 150 ms throughout, which must NOT produce a revision change.
(function () {
  var total = document.getElementById('total');
  var spinner = document.getElementById('spinner');
  setInterval(function () { spinner.className = spinner.className === 'spin-a' ? 'spin-b' : 'spin-a'; }, 150);
  function mutate() { total.textContent = '$4.99'; }
  var q = new URLSearchParams(window.location.search);
  var delay = Math.min(10000, Math.max(100, Number(q.get('delay')) || 1000));
  if (q.get('manual') === '1') window.addEventListener('sd-fixture-mutate', mutate);
  else setTimeout(mutate, delay);
})();
