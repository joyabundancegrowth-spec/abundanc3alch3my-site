(function () {
  "use strict";
  var token = new URLSearchParams(location.search).get("token") || "";
  var apiBase = document.querySelector('meta[name="fok-api-base"]').content.replace(/\/$/, "");
  var endpoint = apiBase + "/api/first-offer-kit/kit";
  var status = document.getElementById("access-status");
  var retry = document.getElementById("retry");

  function videoSlot(video, fallbackText, label) {
    if (video && video.src) {
      var wrap = document.createElement("div");
      wrap.className = "video-embed";
      if (video.kind === "mp4") {
        var player = document.createElement("video");
        player.controls = true;
        player.preload = "metadata";
        player.src = video.src;
        player.setAttribute("aria-label", label);
        wrap.append(player);
      } else {
        var frame = document.createElement("iframe");
        frame.src = video.src;
        frame.title = label;
        frame.loading = "lazy";
        frame.allowFullscreen = true;
        frame.referrerPolicy = "strict-origin-when-cross-origin";
        frame.setAttribute("allow", "fullscreen; picture-in-picture");
        wrap.append(frame);
      }
      return wrap;
    }
    if (!fallbackText) {
      var empty = document.createElement("span");
      empty.hidden = true;
      return empty;
    }
    var note = document.createElement("p");
    note.className = "video-slot";
    note.textContent = fallbackText;
    return note;
  }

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
    document.getElementById("kit").hidden = true;
    status.textContent = "Checking your access link...";
    if (token.length !== 32 || !/^[a-f0-9]{32}$/.test(token)) {
      status.textContent = "That kit link is not valid. Open the full link from your paid order, or email hello@brandonhuston.com.";
      return;
    }
    try {
      var response = await fetch(endpoint, { headers: { Authorization: "Bearer " + token }, cache: "no-store", referrerPolicy: "no-referrer" });
      var data = await response.json();
      if (data.code === "access_ended") {
        document.getElementById("kit-content").replaceChildren();
        status.textContent = "Your access to this kit has ended because the order was refunded. If this is a mistake, email hello@brandonhuston.com.";
        return;
      }
      if (!response.ok) throw new Error(data.error || "Could not open the kit.");
      render(data);
      status.textContent = "Your kit is ready" + (data.email ? " for " + data.email : "") + ". Start below.";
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
    var startBlock = section("start", "Start here", data.startHere, content);
    startBlock.insertBefore(videoSlot(data.videos && data.videos.start, "", "Start here video"), startBlock.querySelector("pre"));
    data.prompts.forEach(function (step) {
      var block = section("step-" + step.number, "Prompt " + step.number + ": " + step.title, step.prompt, content);
      block.querySelector("pre").className = "prompt";
      var video = videoSlot(data.videos && data.videos[String(step.number)], "Step video: " + step.video, "Step " + step.number + " video");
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
    var templates = section("templates", "Templates", "", content);
    templates.querySelector("pre").remove();
    var templateBody = document.createElement("div");
    templateBody.innerHTML = data.templatesHtml;
    templates.append(templateBody);
    templateBody.querySelectorAll("table").forEach(function (table, index) {
      var copyTable = document.createElement("button");
      copyTable.type = "button";
      copyTable.textContent = "Copy " + (index === 0 ? "contact list" : "reply log") + " as a table";
      copyTable.addEventListener("click", async function () {
        try {
          // Inline borders survive rich paste into Google Docs.
          var copy = table.cloneNode(true);
          copy.style.borderCollapse = "collapse";
          copy.querySelectorAll("th, td").forEach(function (cell) { cell.style.cssText = "border:1px solid #777;padding:6px;vertical-align:top"; });
          await navigator.clipboard.write([new ClipboardItem({
            "text/html": new Blob([copy.outerHTML], { type: "text/html" }),
            "text/plain": new Blob([table.innerText], { type: "text/plain" }),
          })]);
          copyTable.textContent = "Copied table for Google Docs";
        } catch (_) {
          copyTable.textContent = "Table copy unavailable. Use the HTML download above.";
        }
      });
      table.parentNode.before(copyTable);
    });
    section("sample", "A small labeled sample", data.sample, content);
    section("skip", "What to skip", data.whatToSkip, content);
    var finish = section("finish", "Finish checklist", "", content);
    finish.querySelector("pre").remove();
    var savedChecks = [];
    try { savedChecks = JSON.parse(localStorage.getItem("fok-finish-v1") || "[]"); } catch (_) {}
    if (!Array.isArray(savedChecks)) savedChecks = [];
    var checklist = document.createElement("ul");
    checklist.className = "finish-checklist";
    data.finishChecklist.split("\n").forEach(function (line) {
      if (line.indexOf("- [ ] ") === 0) {
        var index = checklist.children.length;
        var row = document.createElement("li");
        var label = document.createElement("label");
        var input = document.createElement("input");
        input.type = "checkbox";
        input.checked = savedChecks[index] === true;
        input.addEventListener("change", function () {
          savedChecks[index] = input.checked;
          try {
            localStorage.setItem("fok-finish-v1", JSON.stringify(savedChecks));
          } catch (_) {
            document.getElementById("tool-status").textContent = "Checklist storage is unavailable. Keep your progress in your own document.";
          }
        });
        label.append(input, document.createTextNode(" " + line.slice(6)));
        row.append(label);
        checklist.append(row);
      } else if (line.trim()) {
        var note = document.createElement("p");
        note.textContent = line;
        finish.append(note);
      }
    });
    finish.insertBefore(checklist, finish.firstChild.nextSibling);
    var localNote = document.createElement("p");
    localNote.textContent = "Ticks stay only in this browser. Your answers are not stored here or sent with the checklist.";
    finish.append(localNote);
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
      var block = section("bump-" + bump.kind, bump.title, bump.instructions, bumps);
      if (bump.kind === "blueprint") {
        var link = document.createElement("a");
        link.href = "https://reading.brandonhuston.com/kit-blueprint/begin?ref=" + encodeURIComponent(token);
        link.textContent = "Open your Blueprint";
        link.rel = "noreferrer";
        link.referrerPolicy = "no-referrer";
        block.append(link);
      }
    });
    document.getElementById("voice-form").hidden = !data.bumps.some(function (bump) { return bump.kind === "voice"; });
  }

  async function download(format) {
    var toolStatus = document.getElementById("tool-status");
    try {
      var response = await fetch(apiBase + "/api/first-offer-kit/kit/download?format=" + format, { headers: { Authorization: "Bearer " + token }, cache: "no-store", referrerPolicy: "no-referrer" });
      if (!response.ok) {
        var data = await response.json();
        throw new Error(data.error || "Could not download the kit.");
      }
      var objectUrl = URL.createObjectURL(await response.blob());
      var link = document.createElement("a");
      link.href = objectUrl;
      link.download = "first-offer-kit." + format;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1000);
      toolStatus.textContent = "Download started. Keep the file in your own documents.";
    } catch (error) {
      toolStatus.textContent = error.message;
    }
  }
  document.getElementById("download").addEventListener("click", function () { download("md"); });
  document.getElementById("download-html").addEventListener("click", function () { download("html"); });
  document.getElementById("print").addEventListener("click", function () { window.print(); });
  document.getElementById("voice-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var text = document.getElementById("offer-text").value.trim();
    var result = document.getElementById("submission-status");
    if (text.length < 20) {
      result.textContent = "Paste your finished one-page offer first.";
      return;
    }
    var emailLink = document.getElementById("offer-email");
    emailLink.href = "mailto:hello@brandonhuston.com?subject=" + encodeURIComponent("One-page offer for review") + "&body=" + encodeURIComponent(text);
    emailLink.hidden = false;
    result.textContent = "Email prepared, not sent. Open the link and send from the address you paid with. If your email app leaves out the text, copy the offer into the email yourself.";
  });
  retry.addEventListener("click", checkAccess);
  checkAccess();
})();
