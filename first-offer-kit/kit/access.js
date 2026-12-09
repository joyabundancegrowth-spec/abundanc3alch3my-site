(function () {
  "use strict";
  var token = new URLSearchParams(location.search).get("token") || "";
  var apiBase = document.querySelector('meta[name="fok-api-base"]').content.replace(/\/$/, "");
  var endpoint = apiBase + "/api/first-offer-kit/kit?token=" + encodeURIComponent(token);
  var status = document.getElementById("access-status");
  var retry = document.getElementById("retry");

  function section(id, title, text, parent) {
    var block = document.createElement("section");
    block.id = id;
    var heading = document.createElement("h2");
    heading.textContent = title;
    var body = document.createElement("pre");
    body.textContent = text;
    block.append(heading, body);
    parent.append(block);
    return block;
  }

  async function checkAccess() {
    retry.hidden = true;
    status.textContent = "Checking your access link...";
    if (token.length !== 32 || !/^[a-f0-9]{32}$/.test(token)) {
      status.textContent = "That kit link is not valid. Open the full link from your paid order, or email hello@brandonhuston.com.";
      return;
    }
    try {
      var response = await fetch(endpoint, { cache: "no-store", referrerPolicy: "no-referrer" });
      var data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not open the kit.");
      render(data);
      status.textContent = "Your kit is ready. Start below.";
      document.getElementById("kit").hidden = false;
    } catch (error) {
      status.textContent = error.message + " For help, email hello@brandonhuston.com.";
      retry.hidden = false;
    }
  }

  function render(data) {
    var content = document.getElementById("kit-content");
    var nav = document.getElementById("steps-nav");
    content.replaceChildren();
    nav.replaceChildren();
    section("start", "Start here", data.startHere, content);
    data.prompts.forEach(function (step) {
      var block = section("step-" + step.number, "Prompt " + step.number + ": " + step.title, step.prompt, content);
      block.querySelector("pre").className = "prompt";
      var video = document.createElement("p");
      video.className = "video-slot";
      video.textContent = "Step video: " + step.video;
      var copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = "Copy prompt " + step.number;
      copy.addEventListener("click", async function () {
        try {
          await navigator.clipboard.writeText(step.prompt);
          copy.textContent = "Copied";
        } catch (_) {
          copy.textContent = "Select the prompt text below and copy it";
        }
      });
      block.insertBefore(video, block.querySelector("pre"));
      block.insertBefore(copy, block.querySelector("pre"));
      var link = document.createElement("a");
      link.href = "#step-" + step.number;
      link.textContent = "Prompt " + step.number;
      nav.append(link);
    });
    section("templates", "Templates", data.templates, content);
    section("sample", "A small labeled sample", data.sample, content);
    section("skip", "What to skip", data.whatToSkip, content);
    section("finish", "Finish checklist", data.finishChecklist, content);
    var resources = section("resources", "Help and optional resources", data.resources, content);
    var resourceLinks = document.createElement("nav");
    [["https://write.brandonhuston.com/", "Open the free Writing Studio"], ["mailto:hello@brandonhuston.com", "Email Brandon"]].forEach(function (item) {
      var link = document.createElement("a");
      link.href = item[0];
      link.textContent = item[1];
      resourceLinks.append(link);
    });
    resources.append(resourceLinks);
    var bumps = document.getElementById("bump-content");
    bumps.replaceChildren();
    document.getElementById("add-ons").hidden = data.bumps.length === 0;
    data.bumps.forEach(function (bump) {
      section("bump-" + bump.kind, bump.title, bump.instructions, bumps);
    });
    document.getElementById("voice-form").hidden = !data.bumps.some(function (bump) { return bump.kind === "voice"; });
    document.getElementById("order-link").href = "/first-offer-kit/thanks/?order=" + encodeURIComponent(token);
  }

  document.getElementById("download").addEventListener("click", async function () {
    var toolStatus = document.getElementById("tool-status");
    try {
      var response = await fetch(apiBase + "/api/first-offer-kit/kit/download?token=" + encodeURIComponent(token), { cache: "no-store", referrerPolicy: "no-referrer" });
      if (!response.ok) {
        var data = await response.json();
        throw new Error(data.error || "Could not download the kit.");
      }
      var objectUrl = URL.createObjectURL(await response.blob());
      var link = document.createElement("a");
      link.href = objectUrl;
      link.download = "first-offer-kit.md";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1000);
      toolStatus.textContent = "Download started. Keep the file in your own documents.";
    } catch (error) {
      toolStatus.textContent = error.message;
    }
  });
  document.getElementById("print").addEventListener("click", function () { window.print(); });
  document.getElementById("voice-form").addEventListener("submit", async function (event) {
    event.preventDefault();
    var button = document.getElementById("submit-offer");
    var result = document.getElementById("submission-status");
    button.disabled = true;
    result.textContent = "Saving...";
    try {
      var response = await fetch(apiBase + "/api/first-offer-kit/submission", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orderToken: token, kind: "voice", text: document.getElementById("offer-text").value }),
        cache: "no-store",
        referrerPolicy: "no-referrer",
      });
      var data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save the offer.");
      result.textContent = "Saved to your purchase record for Brandon to review. Keep a copy in your own document.";
    } catch (error) {
      result.textContent = error.message;
      button.disabled = false;
    }
  });
  retry.addEventListener("click", checkAccess);
  checkAccess();
})();
