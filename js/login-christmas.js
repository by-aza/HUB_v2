(() => {
    "use strict";

    /* Preferința salvată are prioritate; implicit activăm tema doar în decembrie. */
    const preferenceKey = "hub.login.christmasTheme";
    const toggle = document.getElementById("winter-toggle");
    const scene = document.getElementById("winter-scene");
    const greeting = document.getElementById("winter-greeting");
    let enabled = new Date().getMonth() === 11;

    try {
        const saved = localStorage.getItem(preferenceKey);
        if (saved === "on" || saved === "off") enabled = saved === "on";
    } catch { /* Tema funcționează și când stocarea locală este blocată. */ }

    /* Ascunderea scenei oprește animațiile și restabilește stilul de bază. */
    function renderTheme() {
        document.body.classList.toggle("login-winter", enabled);
        toggle.setAttribute("aria-pressed", String(enabled));
        scene.hidden = greeting.hidden = !enabled;
    }

    renderTheme();
    toggle.hidden = false;
    toggle.addEventListener("click", () => {
        enabled = !enabled;
        renderTheme();
        try {
            localStorage.setItem(preferenceKey, enabled ? "on" : "off");
        } catch { /* Preferința rămâne activă pentru pagina curentă. */ }
    });
})();
