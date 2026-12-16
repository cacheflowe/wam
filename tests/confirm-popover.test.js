import { describe, it, expect, afterEach } from "vitest";
import { confirmPopover, alertPopover, promptPopover } from "../src/web-audio/ui/confirm-popover.js";

describe("confirmPopover", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("uses native popover='auto' attribute and renders message + action buttons", async () => {
    const promise = confirmPopover("Remove Kick?", {
      confirmLabel: "Remove",
      cancelLabel: "Keep",
      tone: "danger",
    });

    const pop = document.body.querySelector(".wam-confirm-popover");
    expect(pop).toBeTruthy();
    expect(pop.getAttribute("popover")).toBe("auto");
    expect(pop.getAttribute("role")).toBe("alertdialog");
    expect(pop.querySelector(".wam-confirm-msg").textContent).toBe("Remove Kick?");
    expect(pop.querySelector("[data-confirm-cancel]").textContent).toBe("Keep");
    const okBtn = pop.querySelector("[data-confirm-ok]");
    expect(okBtn.textContent).toBe("Remove");
    expect(okBtn.dataset.tone).toBe("danger");

    okBtn.click();
    expect(await promise).toBe(true);
    expect(document.body.querySelector(".wam-confirm-popover")).toBeNull();
  });

  it("resolves false on Cancel click, Escape keydown, and native toggle close", async () => {
    const p1 = confirmPopover("First?");
    document.querySelector("[data-confirm-cancel]").click();
    expect(await p1).toBe(false);
    expect(document.querySelector(".wam-confirm-popover")).toBeNull();

    const p2 = confirmPopover("Second?");
    const pop2 = document.querySelector(".wam-confirm-popover");
    pop2.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await p2).toBe(false);
    expect(document.querySelector(".wam-confirm-popover")).toBeNull();

    const p3 = confirmPopover("Third?");
    const pop3 = document.querySelector(".wam-confirm-popover");
    const toggleEv = new Event("toggle");
    toggleEv.newState = "closed";
    pop3.dispatchEvent(toggleEv);
    expect(await p3).toBe(false);
    expect(document.querySelector(".wam-confirm-popover")).toBeNull();
  });

  it("dismisses an open confirmation as false when a new one is opened", async () => {
    const first = confirmPopover("First question?");
    expect(document.querySelectorAll(".wam-confirm-popover")).toHaveLength(1);

    const second = confirmPopover("Second question?");
    expect(await first).toBe(false);
    expect(document.querySelectorAll(".wam-confirm-popover")).toHaveLength(1);
    expect(document.querySelector(".wam-confirm-msg").textContent).toBe("Second question?");

    document.querySelector("[data-confirm-ok]").click();
    expect(await second).toBe(true);
  });

  it("alertPopover renders popover='auto' with OK button and resolves on click or Escape", async () => {
    const p1 = alertPopover("Saved!", { okLabel: "Got it", tone: "accent" });
    const pop1 = document.body.querySelector(".wam-confirm-popover");
    expect(pop1).toBeTruthy();
    expect(pop1.getAttribute("popover")).toBe("auto");
    expect(pop1.querySelector(".wam-confirm-msg").textContent).toBe("Saved!");
    expect(pop1.querySelector("[data-confirm-cancel]")).toBeNull();
    const okBtn = pop1.querySelector("[data-confirm-ok]");
    expect(okBtn.textContent).toBe("Got it");

    okBtn.click();
    expect(await p1).toBeUndefined();
    expect(document.body.querySelector(".wam-confirm-popover")).toBeNull();

    const p2 = alertPopover("Error!");
    document.querySelector(".wam-confirm-popover").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await p2).toBeUndefined();
    expect(document.body.querySelector(".wam-confirm-popover")).toBeNull();
  });

  it("promptPopover pre-fills default, submits edited text on click or Enter, and returns null on Cancel/Escape", async () => {
    const p1 = promptPopover("Scene name", "Intro", { confirmLabel: "Rename" });
    const pop1 = document.body.querySelector(".wam-confirm-popover");
    expect(pop1).toBeTruthy();
    expect(pop1.getAttribute("popover")).toBe("auto");
    const input1 = pop1.querySelector("input[data-prompt-input]");
    expect(input1).toBeTruthy();
    expect(input1.value).toBe("Intro");
    input1.value = "Drop";
    pop1.querySelector("[data-confirm-ok]").click();
    expect(await p1).toBe("Drop");

    const p2 = promptPopover("Preset name", "Acid");
    const input2 = document.querySelector("input[data-prompt-input]");
    input2.value = "Warm Acid";
    input2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(await p2).toBe("Warm Acid");

    const p3 = promptPopover("Cancel test", "Value");
    document.querySelector("[data-confirm-cancel]").click();
    expect(await p3).toBeNull();

    const p4 = promptPopover("Escape test", "Value");
    document.querySelector(".wam-confirm-popover").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(await p4).toBeNull();
  });

  it("promptPopover supports multiline read-only copy view without a cancel button", async () => {
    const p = promptPopover("Copy this JSON:", '{"a":1}', {
      confirmLabel: "Done",
      multiline: true,
      readOnly: true,
    });
    const pop = document.body.querySelector(".wam-confirm-popover");
    const textarea = pop.querySelector("textarea[data-prompt-input]");
    expect(textarea).toBeTruthy();
    expect(textarea.readOnly).toBe(true);
    expect(textarea.value).toBe('{"a":1}');
    expect(pop.querySelector("[data-confirm-cancel]")).toBeNull();

    pop.querySelector("[data-confirm-ok]").click();
    expect(await p).toBe('{"a":1}');
  });
});
