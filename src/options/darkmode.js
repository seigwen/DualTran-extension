var $ = document.querySelector.bind(document);

function enableDarkMode() {
  sessionStorage.setItem("darkModeIsEnabled", "yes");
  if (!$("#darkModeElement")) {
    const el = document.createElement("style");
    el.setAttribute("id", "darkModeElement");
    el.setAttribute("rel", "stylesheet");
    el.textContent = `
            * {
                scrollbar-color: #202324 #454a4d;
            }
  
            #donation * {
                background-color: #87CEEB !important;
            }
  
            #donation select {
                color: black !important;
                background-color: rgb(231, 230, 228) !important;
            }
  
            html {
                color-scheme: dark;
            }

            html *, nav, #header {
                color: rgb(231, 230, 228) !important;
                background-color: #181a1b !important;
            }

            /* W3.CSS paints the selected sidebar row with white!important; keep the
               active state visible without flashing a white slab in dark mode. */
            .w3-light-grey, .w3-white {
                background-color: #3a3a3a !important;
                color: rgb(231, 230, 228) !important;
            }

            /* Native form controls must render their dark variants, not light
               grey squares on the dark canvas. */
            input[type="checkbox"], input[type="radio"] {
                accent-color: #3b82f6;
            }

            /* W3.CSS leaves checkboxes to the browser; Chromium's dark variant is a
               flat light-grey tile here. Draw a real dark control instead. */
            input[type="checkbox"].w3-check {
                appearance: none;
                -webkit-appearance: none;
                width: 20px !important;
                height: 20px !important;
                top: 0 !important;
                vertical-align: middle;
                background-color: #2b2b2b !important;
                border: 1px solid #6b6b6b !important;
                border-radius: 4px;
            }
            input[type="checkbox"].w3-check:checked {
                background-color: #3b82f6 !important;
                border-color: #3b82f6 !important;
                background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath fill='white' d='M6.2 11.2 3 8l1.4-1.4 1.8 1.8 5.4-5.4L13 4.4z'/%3E%3C/svg%3E") !important;
                background-repeat: no-repeat !important;
                background-position: center !important;
                background-size: 16px 16px !important;
            }

            input, select, textarea, button {
                border-color: #4a4a4a !important;
            }

            button:hover {
                background-color: #333333 !important;
            }

            /* DUAA-52: custom-drawn radios (independent of native dark controls) */
            input[type="radio"].dt-radio {
                background-color: #2b2b2b !important;
                border-color: #7a7a7a !important;
            }
            input[type="radio"].dt-radio:checked { border-color: #3b82f6 !important; }
            label.dt-radio-option:hover input[type="radio"].dt-radio:not(:disabled) {
                border-color: #3b82f6 !important;
            }

            /* DUAA-52: section cards / subcards (border only, no background reliance) */
            .dt-settings-card { border-color: #4a4a4a !important; }
            .dt-settings-subcard,
            .dt-settings-card .w3-card,
            .dt-settings-card .w3-card-4 { border-color: #3a3a3a !important; }

            /* DUAA-64: dark mode for the #others custom checkboxes */
            #others input[type="checkbox"].dt-checkbox {
                background-color: #2b2b2b !important;
                border-color: #7a7a7a !important;
            }
            #others input[type="checkbox"].dt-checkbox:checked {
                background-color: #3b82f6 !important;
                border-color: #3b82f6 !important;
            }
            #others label.dt-check-option:hover input[type="checkbox"].dt-checkbox:not(:disabled) {
                border-color: #3b82f6 !important;
            }
            `;
    document.head.appendChild(el);
  }
}
if (sessionStorage.getItem("darkModeIsEnabled") === "yes") {
  enableDarkMode();
}

function disableDarkMode() {
  sessionStorage.setItem("darkModeIsEnabled", "no");
  if ($("#darkModeElement")) {
    $("#darkModeElement").remove();
  }
}

export { enableDarkMode, disableDarkMode }