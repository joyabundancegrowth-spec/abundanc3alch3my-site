(function () {
  "use strict";

  var page = document.body.getAttribute("data-fok-page");
  var apiBase = "";
  var apiMeta = document.querySelector('meta[name="fok-api-base"]');
  if (apiMeta && apiMeta.content) apiBase = apiMeta.content.replace(/\/$/, "");
  var params = new URLSearchParams(location.search);
  var orderToken = params.get("order") || "";

  function money(cents, currency) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD" }).format((cents || 0) / 100);
  }

  function api(path, options) {
    return fetch(apiBase + path, options || {}).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var error = new Error(data.error || "Something went wrong.");
          error.next = data.next;
          throw error;
        }
        return data;
      });
    });
  }

  function post(path, body) {
    return api(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  function fillPrices(config) {
    document.querySelectorAll("[data-money]").forEach(function (node) {
      var item = config.items[node.getAttribute("data-money")];
      if (item && Number.isInteger(item.amount)) node.textContent = money(item.amount, item.currency);
    });
    document.querySelectorAll("[data-compare]").forEach(function (node) {
      var item = config.items[node.getAttribute("data-compare")];
      if (item && item.compareCents && item.compareCents > item.amount) {
        node.hidden = false;
        node.textContent = "Normally " + money(item.compareCents, item.currency);
      } else {
        node.hidden = true;
      }
    });
  }

  function setText(id, text) {
    var node = document.getElementById(id);
    if (node) node.textContent = text || "";
  }

  function showError(id, error) {
    var node = document.getElementById(id);
    if (!node) return;
    node.textContent = error && error.message ? error.message : "";
  }

  if (page === "sales") initSales();
  if (page === "upsell") initOffer("sprint", "/api/first-offer-kit/upsell", "/first-offer-kit/downsell/");
  if (page === "downsell") initOffer("solo", "/api/first-offer-kit/downsell", "/first-offer-kit/thanks/");
  if (page === "thanks") initThanks();

  function initSales() {
    var form = document.getElementById("checkout-form");
    var status = document.getElementById("checkout-status");
    var paymentStep = document.getElementById("payment-step");
    var config;
    var pending;
    var stripe;
    var elements;

    api("/api/first-offer-kit/config").then(function (next) {
      config = next;
      fillPrices(config);
      var consent = document.getElementById("consent-copy");
      if (consent) consent.textContent = config.consentText;
      updateTotal();
      if (!config.chargesEnabled) {
        status.textContent = config.problem || "Card checkout is not connected yet. You can still read the offer.";
      }
    }).catch(function (error) {
      status.textContent = error.message;
    });

    document.querySelectorAll("[data-bump]").forEach(function (box) {
      box.addEventListener("change", updateTotal);
    });

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var consent = document.getElementById("consent");
      if (!consent.checked) {
        status.textContent = "Tick the box that says when your card can be charged again.";
        return;
      }
      if (!config || !config.chargesEnabled) {
        status.textContent = (config && config.problem) || "Card checkout is not connected yet.";
        return;
      }
      var button = document.getElementById("continue-pay");
      button.disabled = true;
      status.textContent = "Opening the card form…";
      post("/api/first-offer-kit/checkout", {
        email: document.getElementById("email").value,
        name: document.getElementById("buyer-name").value,
        consent: true,
        bumps: {
          blueprint: document.getElementById("bump-blueprint").checked,
          voice: document.getElementById("bump-voice").checked,
        },
      }).then(function (checkout) {
        pending = checkout;
        lockBumps(true);
        paymentStep.hidden = false;
        document.getElementById("pay-now").textContent = "Pay " + money(checkout.amount, checkout.currency);
        status.textContent = "Your card is charged " + money(checkout.amount, checkout.currency) + " now. It is charged again only if you click yes on the next page.";
        mountCard(checkout.clientSecret);
      }).catch(function (error) {
        status.textContent = error.message;
        button.disabled = false;
      });
    });

    document.getElementById("pay-now").addEventListener("click", function () {
      if (!stripe || !elements || !pending) return;
      var button = document.getElementById("pay-now");
      button.disabled = true;
      status.textContent = "Confirming the payment…";
      stripe.confirmPayment({
        elements: elements,
        redirect: "if_required",
        confirmParams: {
          return_url: new URL("/first-offer-kit/upsell/?order=" + pending.orderToken, location.origin).href,
        },
      }).then(function (result) {
        if (result.error) {
          status.textContent = result.error.message;
          button.disabled = false;
          return;
        }
        location.href = "/first-offer-kit/upsell/?order=" + pending.orderToken;
      }).catch(function (error) {
        status.textContent = error.message;
        button.disabled = false;
      });
    });

    document.getElementById("change-selection").addEventListener("click", function () {
      pending = null;
      elements = null;
      paymentStep.hidden = true;
      lockBumps(false);
      document.getElementById("continue-pay").disabled = false;
      document.getElementById("payment-element").replaceChildren();
      status.textContent = "Selection changed. Continue when the total looks right. The previous card form was discarded.";
    });

    function updateTotal() {
      if (!config) return;
      var total = config.items.kit.amount;
      if (document.getElementById("bump-blueprint").checked) total += config.items.blueprint.amount;
      if (document.getElementById("bump-voice").checked) total += config.items.voice.amount;
      setText("running-total", money(total, config.items.kit.currency));
    }

    function lockBumps(locked) {
      document.querySelectorAll("#checkout-form input, #checkout-form button#continue-pay").forEach(function (node) {
        if (node.id === "pay-now" || node.id === "change-selection") return;
        node.disabled = locked;
      });
    }

    function mountCard(clientSecret) {
      if (!window.Stripe) {
        status.textContent = "Stripe.js did not load, so the card form cannot open.";
        return;
      }
      stripe = window.Stripe(config.publishableKey);
      elements = stripe.elements({
        clientSecret: clientSecret,
        appearance: {
          theme: "night",
          variables: {
            colorPrimary: "#B600A8",
            colorBackground: "#17181C",
            colorText: "#D7E2EA",
            borderRadius: "12px",
            fontFamily: "Kanit, system-ui, sans-serif",
          },
        },
      });
      elements.create("payment").mount("#payment-element");
    }
  }

  function initOffer(sku, path, declineHref) {
    var yes = document.getElementById("offer-yes");
    var no = document.getElementById("offer-no");
    var status = document.getElementById("offer-status");
    var config;

    api("/api/first-offer-kit/config").then(function (next) {
      config = next;
      fillPrices(config);
      var seat = document.getElementById("seat-count");
      if (seat && sku === "sprint" && config.chargesEnabled) {
        seat.textContent = config.sprint.seatsRemaining + " of " + config.sprint.seatCap + " one-to-one spots left.";
      }
      if (yes && config.items[sku] && Number.isInteger(config.items[sku].amount)) {
        yes.textContent = "Yes, add " + config.items[sku].name + " and charge my card " + money(config.items[sku].amount, config.items[sku].currency);
      }
      if (!orderToken) {
        status.textContent = "This page opens after the kit payment. Start at the kit page.";
        yes.hidden = true;
        no.hidden = true;
        return;
      }
      return post("/api/first-offer-kit/confirm", { orderToken: orderToken });
    }).then(function (confirmed) {
      if (!orderToken || confirmed === undefined) return;
      return api("/api/first-offer-kit/order?token=" + encodeURIComponent(orderToken));
    }).then(function (order) {
      if (!order) return;
      if (!order || order.checkoutStatus !== "succeeded") {
        status.textContent = "The kit payment is not complete yet.";
        yes.hidden = true;
        return;
      }
      setText("buyer-email", order.email);
      if (order.decisions && order.decisions[sku] === "no") {
        showDeclinedOffer();
        return;
      }
      var other = sku === "sprint" ? "solo" : "sprint";
      if ((order.owned || []).some(function (item) { return item.sku === other; })) {
        status.textContent = "You already chose the other option.";
        yes.hidden = true;
        no.textContent = "Continue to your kit";
        no.setAttribute("href", "/first-offer-kit/thanks/?order=" + encodeURIComponent(orderToken));
        return;
      }
      var owned = (order.owned || []).some(function (item) { return item.sku === sku; });
      if (owned || (sku === "solo" && order.sprint && order.sprint.status === "succeeded")) {
        status.textContent = owned ? "This is already on your order." : "You already joined the Sprint.";
        yes.hidden = true;
        no.textContent = "Continue to your kit";
        no.setAttribute("href", "/first-offer-kit/thanks/?order=" + encodeURIComponent(orderToken));
        return;
      }
      if (sku === "sprint" && config.chargesEnabled && config.sprint.seatsRemaining <= 0) {
        status.textContent = "The one-to-one spots are full. You can still take the self-paced version.";
        yes.hidden = true;
      }
    }).catch(function (error) {
      status.textContent = error.message;
    });

    yes.addEventListener("click", function () {
      if (!orderToken) return;
      yes.disabled = true;
      status.textContent = "Charging the card you just used…";
      post(path, { orderToken: orderToken, decision: "yes" }).then(function (result) {
        if (result.status === "requires_action") return authenticate(result.clientSecret).then(function () {
          return post(path + "/confirm", { orderToken: orderToken });
        });
        return result;
      }).then(function (result) {
        if (!result) return;
        if (result.status === "succeeded" || result.next === "thanks" || result.status === "skipped") {
          location.href = "/first-offer-kit/thanks/?order=" + encodeURIComponent(orderToken);
          return;
        }
        if (result.status === "processing" || result.status === "unknown") {
          status.textContent = result.message || "We could not confirm whether the card was charged. Press Yes again to check the same payment.";
          yes.disabled = false;
          return;
        }
        status.textContent = "Press Yes again to check the same payment. A second charge is not started while the first one is still open.";
        yes.disabled = false;
      }).catch(function (error) {
        status.textContent = error.message;
        yes.disabled = false;
        if (error.next === "checkout") showDeclinedOffer();
      });
    });

    no.addEventListener("click", function (event) {
      if (!orderToken) return;
      if (no.getAttribute("href") && no.getAttribute("href").indexOf("/thanks/") !== -1 && no.textContent.indexOf("Continue") === 0) return;
      event.preventDefault();
      if (no.getAttribute("aria-disabled") === "true") return;
      var next = declineHref + "?order=" + encodeURIComponent(orderToken);
      no.setAttribute("aria-disabled", "true");
      post(path, { orderToken: orderToken, decision: "no" }).then(function (result) {
        location.href = result.status === "succeeded" || result.next === "thanks"
          ? "/first-offer-kit/thanks/?order=" + encodeURIComponent(orderToken) : next;
      }).catch(function (error) {
        status.textContent = error.message;
        no.removeAttribute("aria-disabled");
      });
    });

    function showDeclinedOffer() {
      status.textContent = "That offer was declined. To buy it, start a new checkout.";
      yes.hidden = true;
      var restart = document.getElementById("offer-restart");
      if (restart) restart.hidden = false;
    }
  }

  function authenticate(clientSecret) {
    return api("/api/first-offer-kit/config").then(function (config) {
      if (!window.Stripe || !config.publishableKey) throw new Error("The bank asked for an extra check, and Stripe.js is not available.");
      return window.Stripe(config.publishableKey).confirmCardPayment(clientSecret);
    }).then(function (result) {
      if (result.error) throw new Error(result.error.message);
      return result;
    });
  }

  function initThanks() {
    var list = document.getElementById("owned-list");
    var status = document.getElementById("thanks-status");
    var retry = document.getElementById("thanks-retry");
    if (!orderToken) {
      status.textContent = "This page opens from the link after you pay. There is no account to log into.";
      return;
    }
    api("/api/first-offer-kit/config").then(fillPrices).catch(function () {});
    var polls = 0;
    var rendered = false;
    function showOrder(order, kitToken) {
      if (rendered) return;
      rendered = true;
      setText("buyer-email", order.email);
      status.textContent = "Paid with " + order.email + ". Keep this link. It is how you get back to what you bought.";
      if (retry) retry.hidden = true;
      list.replaceChildren();
      order.owned.forEach(function (item) {
        var row = document.createElement("li");
        var name = document.createElement("span");
        name.textContent = item.name;
        var price = document.createElement("b");
        price.textContent = money(item.amount, item.currency);
        row.append(name, price);
        list.append(row);
        var block = document.getElementById("next-" + item.sku);
        if (block) block.hidden = false;
      });
      var kitLink = document.getElementById("kit-access-link");
      if (kitLink) kitLink.href = "/first-offer-kit/kit/?token=" + encodeURIComponent(kitToken);
      var blueprintLink = document.getElementById("blueprint-access-link");
      if (blueprintLink) blueprintLink.href = "https://reading.brandonhuston.com/kit-blueprint/begin?ref=" + encodeURIComponent(kitToken);
      var form = document.getElementById("review-form");
      var kind = document.getElementById("review-kind");
      var hasVoice = order.owned.some(function (item) { return item.sku === "voice"; });
      var hasSolo = order.owned.some(function (item) { return item.sku === "solo"; });
      if (hasVoice || hasSolo) {
        form.hidden = false;
        if (!hasVoice && kind.querySelector('[value="voice"]')) kind.querySelector('[value="voice"]').remove();
        if (!hasSolo && kind.querySelector('[value="solo"]')) kind.querySelector('[value="solo"]').remove();
      }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var button = document.getElementById("review-send");
        button.disabled = true;
        post("/api/first-offer-kit/submission", {
          orderToken: orderToken,
          kind: kind.value,
          text: document.getElementById("review-text").value,
        }).then(function () {
          setText("review-status", "Saved. Brandon reads it from the purchase record and replies with one voice note.");
        }).catch(function (error) {
          setText("review-status", error.message);
          button.disabled = false;
        });
      });
    }
    function tick() {
      post("/api/first-offer-kit/confirm", { orderToken: orderToken }).catch(function () { return null; })
        .then(function () { return api("/api/first-offer-kit/order?token=" + encodeURIComponent(orderToken)); })
        .then(function (order) {
          if (order.checkoutStatus === "succeeded") {
            return post("/api/first-offer-kit/kit-access", { orderToken: orderToken }).then(function (access) {
              showOrder(order, access.kitToken);
            });
          }
          if ((order.checkoutStatus === "processing" || order.checkoutStatus === "pending" || order.checkoutStatus === "unknown") && polls < 8) {
            polls += 1;
            status.textContent = "Confirming the payment. This page will check again.";
            if (retry) retry.hidden = false;
            setTimeout(tick, 1500);
            return;
          }
          status.textContent = "The payment is not confirmed yet. Check again in a moment.";
          if (retry) retry.hidden = false;
        }).catch(function (error) {
          status.textContent = error.message;
          if (retry) retry.hidden = false;
        });
    }
    if (retry) retry.addEventListener("click", function () { polls = 0; tick(); });
    tick();
  }
})();
