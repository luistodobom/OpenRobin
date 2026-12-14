function show(enabled) {
    if (typeof enabled === "boolean") {
        document.body.classList.toggle(`state-on`, enabled);
        document.body.classList.toggle(`state-off`, !enabled);
    } else {
        document.body.classList.remove(`state-on`);
        document.body.classList.remove(`state-off`);
    }
}

// Called by ViewController with SystemLanguageModel's availability.
const MODEL_TEXT = {
    ready: "Apple Intelligence: Ready",
    appleIntelligenceNotEnabled: "Apple Intelligence is off. Turn it on in System Settings → Apple Intelligence & Siri.",
    modelNotReady: "macOS is still downloading the Apple Intelligence model. ReWord will work once it’s done.",
    deviceNotEligible: "This Mac can’t run Apple Intelligence, which ReWord needs. It requires a Mac with Apple silicon.",
};
function showModel(state) {
    document.querySelector(".model-text").innerText = MODEL_TEXT[state] || MODEL_TEXT.appleIntelligenceNotEnabled;
    document.querySelector(".model").dataset.state = state in MODEL_TEXT ? state : "appleIntelligenceNotEnabled";
}

function openPreferences() {
    webkit.messageHandlers.controller.postMessage("open-preferences");
}

document.querySelector("button.open-preferences").addEventListener("click", openPreferences);
