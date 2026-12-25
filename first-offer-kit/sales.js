/* Presentation only. kit.js continues to own checkout, consent, prices and payments. */
(function () {
  "use strict";
  var dialog = document.getElementById("checkout-dialog");
  var opener;
  var mobile = window.matchMedia("(max-width: 720px)");
  var contents = document.querySelector(".included-sidebar");
  var secondBanner = document.querySelector('[data-ras-section="14"]');
  var bannerHome = document.createComment("Desktop position of the second offer banner");
  secondBanner.before(bannerHome);

  // The reference puts this banner before the stacked contents on mobile.
  function placeBanner() {
    // The included sidebar now comes before the story text in the markup, so put the banner after the story text (its old mobile spot).
    var storyText = contents.parentElement && contents.parentElement.querySelector(".main-column");
    if (mobile.matches) {
      if (storyText) storyText.after(secondBanner);
      else contents.before(secondBanner);
    }
    else bannerHome.after(secondBanner);
  }
  placeBanner();
  mobile.addEventListener("change", placeBanner);

  document.querySelectorAll("[data-open-checkout]").forEach(function (button) {
    button.addEventListener("click", function () {
      opener = button;
      dialog.showModal();
      document.body.classList.add("checkout-open");
    });
  });

  document.querySelectorAll("[data-close-checkout]").forEach(function (button) {
    button.addEventListener("click", function () { dialog.close(); });
  });

  dialog.addEventListener("click", function (event) {
    if (event.target !== dialog) return;
    var rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });

  dialog.addEventListener("close", function () {
    document.body.classList.remove("checkout-open");
    if (opener) opener.focus({ preventScroll: true });
  });
})();
