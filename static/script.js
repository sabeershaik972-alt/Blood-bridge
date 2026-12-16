/* BloodBridge Frontend Interactivity, Validation, and API Integration */

(function () {
    "use strict";

    const VALID_BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

    function getCsrfToken() {
        const meta = document.querySelector('meta[name="csrf-token"]');
        return meta ? meta.getAttribute("content") : "";
    }

    function setCsrfToken(newToken) {
        const meta = document.querySelector('meta[name="csrf-token"]');
        if (meta && newToken) {
            meta.setAttribute("content", newToken);
        }
        document.querySelectorAll('input[name="csrf_token"]').forEach((input) => {
            if (newToken) input.value = newToken;
        });
    }

    function showToast(message, isError = false) {
        const container = document.getElementById("toastContainer");
        if (!container) return;
        const toast = document.createElement("div");
        toast.className = `toast${isError ? " error" : ""}`;
        toast.textContent = message;
        container.appendChild(toast);
        setTimeout(() => {
            toast.remove();
        }, 4200);
    }

    async function apiRequest(url, options = {}) {
        const headers = Object.assign(
            {
                "Content-Type": "application/json",
                "X-CSRF-Token": getCsrfToken(),
            },
            options.headers || {}
        );
        const response = await fetch(url, Object.assign({}, options, { headers }));
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            const err = new Error(data.error || "Request failed.");
            err.status = response.status;
            err.data = data;
            throw err;
        }
        return data;
    }

    // ------------------------------------------------------------------
    // Navbar & Flash Dismiss
    // ------------------------------------------------------------------
    const navToggle = document.getElementById("navToggle");
    const navMenu = document.getElementById("navMenu");
    if (navToggle && navMenu) {
        navToggle.addEventListener("click", () => {
            const expanded = navToggle.getAttribute("aria-expanded") === "true";
            navToggle.setAttribute("aria-expanded", String(!expanded));
            navMenu.classList.toggle("open");
        });
    }

    document.querySelectorAll(".alert-close").forEach((btn) => {
        btn.addEventListener("click", () => {
            const alertEl = btn.closest(".alert");
            if (alertEl) alertEl.remove();
        });
    });

    // ------------------------------------------------------------------
    // Login Modal
    // ------------------------------------------------------------------
    const loginModal = document.getElementById("loginModal");
    const modalLoginForm = document.getElementById("modalLoginForm");
    const modalLoginError = document.getElementById("modalLoginError");

    function openLoginModal() {
        if (!loginModal) return;
        loginModal.hidden = false;
        const userInput = document.getElementById("modalUsername");
        if (userInput) userInput.focus();
    }

    function closeLoginModal() {
        if (!loginModal) return;
        loginModal.hidden = true;
        if (modalLoginError) {
            modalLoginError.hidden = true;
            modalLoginError.textContent = "";
        }
    }

    const openLoginModalBtn = document.getElementById("openLoginModalBtn");
    if (openLoginModalBtn) {
        openLoginModalBtn.addEventListener("click", openLoginModal);
    }

    document.addEventListener("click", (event) => {
        const trigger = event.target.closest("[data-open-login]");
        if (trigger) {
            openLoginModal();
        }
    });

    ["closeLoginModalBtn", "cancelLoginModalBtn"].forEach((id) => {
        const btn = document.getElementById(id);
        if (btn) btn.addEventListener("click", closeLoginModal);
    });

    if (loginModal) {
        loginModal.addEventListener("click", (event) => {
            if (event.target === loginModal) closeLoginModal();
        });
    }

    if (modalLoginForm) {
        modalLoginForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            const username = document.getElementById("modalUsername").value.trim();
            const password = document.getElementById("modalPassword").value;
            const submitBtn = document.getElementById("modalLoginSubmit");

            if (!username || !password) {
                modalLoginError.textContent = "Username and password are required.";
                modalLoginError.hidden = false;
                return;
            }

            submitBtn.disabled = true;
            submitBtn.textContent = "Signing in...";
            modalLoginError.hidden = true;

            try {
                const res = await apiRequest("/api/auth/login", {
                    method: "POST",
                    body: JSON.stringify({ username, password }),
                });
                if (res.csrf_token) setCsrfToken(res.csrf_token);
                showToast(`Signed in as ${res.user.username}. Refreshing view...`);
                window.location.reload();
            } catch (err) {
                modalLoginError.textContent = err.message || "Authentication failed.";
                modalLoginError.hidden = false;
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = "Sign In";
            }
        });
    }

    // ------------------------------------------------------------------
    // Donor Registration Validation & AJAX Submission
    // ------------------------------------------------------------------
    const registerForm = document.getElementById("donorRegisterForm");
    if (registerForm) {
        const fields = [
            "full_name",
            "email",
            "mobile_number",
            "blood_group",
            "city",
            "availability_status",
        ];

        function clearRegisterErrors() {
            fields.forEach((field) => {
                const input = document.getElementById(field);
                const errSpan = document.getElementById(`error_${field}`);
                if (input) input.classList.remove("input-invalid");
                if (errSpan) errSpan.textContent = "";
            });
            const banner = document.getElementById("registerFormError");
            if (banner) {
                banner.hidden = true;
                banner.textContent = "";
            }
        }

        function setFieldError(field, message) {
            const input = document.getElementById(field);
            const errSpan = document.getElementById(`error_${field}`);
            if (input) input.classList.add("input-invalid");
            if (errSpan) errSpan.textContent = message;
        }

        function validateRegisterClient(payload) {
            const errs = {};
            if (!/^[A-Za-z][A-Za-z\s.'-]{1,99}$/.test(payload.full_name)) {
                errs.full_name = "Enter a valid full name (2-100 characters).";
            }
            if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(payload.email)) {
                errs.email = "Enter a valid email address.";
            }
            const digits = payload.mobile_number.replace(/\D/g, "");
            if (!/^\+?[0-9][0-9\s()-]{8,18}[0-9]$/.test(payload.mobile_number) || digits.length < 10 || digits.length > 15) {
                errs.mobile_number = "Enter a valid mobile number (10-15 digits).";
            }
            if (!VALID_BLOOD_GROUPS.includes(payload.blood_group)) {
                errs.blood_group = "Select a valid blood group.";
            }
            if (!/^[A-Za-z][A-Za-z\s.'-]{1,79}$/.test(payload.city)) {
                errs.city = "Enter a valid city name.";
            }
            if (!["Available", "Unavailable"].includes(payload.availability_status)) {
                errs.availability_status = "Select Available or Unavailable.";
            }
            return errs;
        }

        registerForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            clearRegisterErrors();

            const payload = {
                full_name: document.getElementById("full_name").value.trim(),
                email: document.getElementById("email").value.trim(),
                mobile_number: document.getElementById("mobile_number").value.trim(),
                blood_group: document.getElementById("blood_group").value.trim().toUpperCase(),
                city: document.getElementById("city").value.trim(),
                availability_status: document.getElementById("availability_status").value.trim(),
            };

            const clientErrors = validateRegisterClient(payload);
            if (Object.keys(clientErrors).length > 0) {
                Object.entries(clientErrors).forEach(([k, v]) => setFieldError(k, v));
                return;
            }

            const submitBtn = document.getElementById("registerSubmitBtn");
            submitBtn.disabled = true;
            submitBtn.textContent = "Submitting...";

            try {
                const res = await apiRequest("/api/donors", {
                    method: "POST",
                    body: JSON.stringify(payload),
                });

                const serverBanner = document.getElementById("serverSuccessBanner");
                if (serverBanner) serverBanner.hidden = true;

                const ajaxBanner = document.getElementById("ajaxSuccessBanner");
                const ajaxText = document.getElementById("ajaxSuccessText");
                if (ajaxBanner && ajaxText) {
                    ajaxText.innerHTML = `Donor <strong>${escapeHtml(res.donor.full_name)}</strong> (${escapeHtml(res.donor.blood_group)}) registered with ID <code>${escapeHtml(res.donor.donor_id)}</code>.`;
                    ajaxBanner.hidden = false;
                }
                registerForm.reset();
                showToast("Donor registered successfully in DynamoDB!");
            } catch (err) {
                const fieldErrors = err.data && err.data.errors ? err.data.errors : {};
                Object.entries(fieldErrors).forEach(([k, v]) => setFieldError(k, v));

                const banner = document.getElementById("registerFormError");
                if (banner) {
                    banner.textContent = err.message || "Unable to register donor.";
                    banner.hidden = false;
                }
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = "Register Donor";
            }
        });
    }

    // ------------------------------------------------------------------
    // Find Blood Search Form (Client Validation + Live API Fetch)
    // ------------------------------------------------------------------
    const findBloodForm = document.getElementById("findBloodForm");
    if (findBloodForm) {
        const errorBanner = document.getElementById("searchValidationError");
        const resultsGrid = document.getElementById("donorResultsGrid");
        const resultsHeader = document.getElementById("resultsHeader");
        const resultsCount = document.getElementById("resultsCount");
        const resultsSubtitle = document.getElementById("resultsSubtitle");

        findBloodForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (errorBanner) {
                errorBanner.hidden = true;
                errorBanner.textContent = "";
            }

            const bloodGroup = document.getElementById("searchBloodGroup").value.trim().toUpperCase();
            const city = document.getElementById("searchCity").value.trim();
            const onlyAvailable = document.getElementById("onlyAvailable").checked;

            if (!bloodGroup && !city) {
                errorBanner.textContent = "Please select a blood group or enter a city to search.";
                errorBanner.hidden = false;
                return;
            }
            if (city && !/^[A-Za-z][A-Za-z\s.'-]{1,79}$/.test(city)) {
                errorBanner.textContent = "Enter a valid city name (2-80 letters).";
                errorBanner.hidden = false;
                return;
            }

            const params = new URLSearchParams();
            if (bloodGroup) params.set("blood_group", bloodGroup);
            if (city) params.set("city", city);
            params.set("only_available", onlyAvailable ? "true" : "false");

            const submitBtn = document.getElementById("searchSubmitBtn");
            submitBtn.disabled = true;
            submitBtn.textContent = "Searching...";

            try {
                const res = await apiRequest(`/api/donors/search?${params.toString()}`, {
                    method: "GET",
                });
                window.history.replaceState({}, "", `/find-blood?${params.toString()}`);

                resultsHeader.hidden = false;
                resultsCount.textContent = String(res.count);
                const parts = [];
                if (bloodGroup) parts.push(`Blood Group: <strong>${escapeHtml(bloodGroup)}</strong>`);
                if (city) parts.push(`City: <strong>${escapeHtml(city)}</strong>`);
                resultsSubtitle.innerHTML = parts.join(" &bull; ");

                renderSearchResults(resultsGrid, res.donors);
            } catch (err) {
                errorBanner.textContent = err.message || "Search failed.";
                errorBanner.hidden = false;
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = "Search Donors";
            }
        });
    }

    function renderSearchResults(container, donors) {
        if (!container) return;
        if (!donors || donors.length === 0) {
            container.innerHTML = `
                <div class="empty-state full-span">
                    <h3>No Matching Donors Found</h3>
                    <p>Try broadening your city filter, selecting another compatible blood group, or unchecking "Available donors only".</p>
                    <a href="/register" class="btn btn-primary">Register a Donor</a>
                </div>
            `;
            return;
        }

        container.innerHTML = donors
            .map((donor) => {
                const isAvail = donor.availability_status === "Available";
                const contactHtml = donor.contact_visible
                    ? `
                        <div class="contact-row"><span>Mobile:</span> <a href="tel:${escapeHtml(donor.mobile_number)}">${escapeHtml(donor.mobile_number)}</a></div>
                        <div class="contact-row"><span>Email:</span> <a href="mailto:${escapeHtml(donor.email)}">${escapeHtml(donor.email)}</a></div>
                    `
                    : `
                        <div class="contact-row masked"><span>Mobile:</span> ${escapeHtml(donor.mobile_number)}</div>
                        <div class="contact-row masked"><span>Email:</span> ${escapeHtml(donor.email)}</div>
                        <button type="button" class="btn-link-inline" data-open-login>Sign in to view contact &rarr;</button>
                    `;

                return `
                    <article class="donor-card">
                        <div class="donor-card-top">
                            <span class="blood-badge">${escapeHtml(donor.blood_group)}</span>
                            <span class="status-pill ${isAvail ? "available" : "unavailable"}">${escapeHtml(donor.availability_status)}</span>
                        </div>
                        <h3 class="donor-name">${escapeHtml(donor.full_name)}</h3>
                        <p class="donor-meta"><span class="meta-label">City:</span> ${escapeHtml(donor.city)}</p>
                        <p class="donor-meta"><span class="meta-label">Donor ID:</span> <code>${escapeHtml(donor.donor_id)}</code></p>
                        <div class="donor-contact-box">${contactHtml}</div>
                    </article>
                `;
            })
            .join("");
    }

    // ------------------------------------------------------------------
    // Admin Dashboard Filtering, Availability Toggle, & Delete Modal
    // ------------------------------------------------------------------
    const donorTableBody = document.getElementById("donorTableBody");
    const dashSearchInput = document.getElementById("dashSearchInput");
    const dashBgFilter = document.getElementById("dashBgFilter");
    const dashStatusFilter = document.getElementById("dashStatusFilter");

    function applyDashboardFilters() {
        if (!donorTableBody) return;
        const query = (dashSearchInput ? dashSearchInput.value : "").trim().toLowerCase();
        const bg = dashBgFilter ? dashBgFilter.value : "";
        const status = dashStatusFilter ? dashStatusFilter.value : "";

        donorTableBody.querySelectorAll("tr[data-donor-id]").forEach((row) => {
            const name = row.dataset.name || "";
            const city = row.dataset.city || "";
            const donorId = (row.dataset.donorId || "").toLowerCase();
            const rowBg = row.dataset.bg || "";
            const rowStatus = row.dataset.status || "";

            const matchesQuery = !query || name.includes(query) || city.includes(query) || donorId.includes(query);
            const matchesBg = !bg || rowBg === bg;
            const matchesStatus = !status || rowStatus === status;

            row.style.display = matchesQuery && matchesBg && matchesStatus ? "" : "none";
        });
    }

    [dashSearchInput, dashBgFilter, dashStatusFilter].forEach((el) => {
        if (el) {
            el.addEventListener("input", applyDashboardFilters);
            el.addEventListener("change", applyDashboardFilters);
        }
    });

    async function refreshDashboardStats() {
        try {
            const res = await apiRequest("/api/dashboard/stats", { method: "GET" });
            const stats = res.stats;
            const totalEl = document.getElementById("kpiTotalDonors");
            const availEl = document.getElementById("kpiAvailableDonors");
            const unavailEl = document.getElementById("kpiUnavailableDonors");
            const citiesEl = document.getElementById("kpiTotalCities");

            if (totalEl) totalEl.textContent = String(stats.total_donors);
            if (availEl) availEl.textContent = String(stats.available_donors);
            if (unavailEl) unavailEl.textContent = String(stats.unavailable_donors);
            if (citiesEl) citiesEl.textContent = String(stats.total_cities);

            const totalDenom = stats.total_donors > 0 ? stats.total_donors : 1;
            document.querySelectorAll("#bgStatsList .bg-stat-row").forEach((row) => {
                const bg = row.dataset.bg;
                const entry = stats.blood_group_stats[bg];
                if (!entry) return;
                const availSpan = row.querySelector(".bg-avail");
                const totalSpan = row.querySelector(".bg-total");
                const fill = row.querySelector(".progress-fill");
                if (availSpan) availSpan.textContent = String(entry.available);
                if (totalSpan) totalSpan.textContent = String(entry.total);
                if (fill) {
                    const pct = stats.total_donors > 0 ? ((entry.total / totalDenom) * 100).toFixed(1) : 0;
                    fill.style.width = `${pct}%`;
                }
            });

            const recentContainer = document.getElementById("recentRegistrationsList");
            if (recentContainer && Array.isArray(stats.recent_registrations)) {
                if (stats.recent_registrations.length === 0) {
                    recentContainer.innerHTML = '<div class="empty-inline">No registrations yet.</div>';
                } else {
                    recentContainer.innerHTML = stats.recent_registrations
                        .map((item) => {
                            const isAvail = item.availability_status === "Available";
                            return `
                                <div class="recent-item">
                                    <div class="recent-left">
                                        <span class="blood-pill">${escapeHtml(item.blood_group)}</span>
                                        <div>
                                            <strong>${escapeHtml(item.full_name)}</strong>
                                            <div class="recent-sub">${escapeHtml(item.city)} &bull; <code>${escapeHtml(item.donor_id)}</code></div>
                                        </div>
                                    </div>
                                    <div class="recent-right">
                                        <span class="status-pill ${isAvail ? "available" : "unavailable"}">${escapeHtml(item.availability_status)}</span>
                                        <span class="recent-date">${escapeHtml((item.created_at || "").slice(0, 10))}</span>
                                    </div>
                                </div>
                            `;
                        })
                        .join("");
                }
            }
        } catch (err) {
            showToast(err.message || "Failed to refresh statistics.", true);
        }
    }

    // Delete Modal Handling
    const deleteModal = document.getElementById("deleteModal");
    let pendingDeleteId = null;

    function openDeleteModal(donorId, donorName) {
        if (!deleteModal) return;
        pendingDeleteId = donorId;
        document.getElementById("deleteDonorId").textContent = donorId;
        document.getElementById("deleteDonorName").textContent = donorName;
        deleteModal.hidden = false;
    }

    function closeDeleteModal() {
        if (!deleteModal) return;
        pendingDeleteId = null;
        deleteModal.hidden = true;
    }

    ["closeDeleteModalBtn", "cancelDeleteModalBtn"].forEach((id) => {
        const btn = document.getElementById(id);
        if (btn) btn.addEventListener("click", closeDeleteModal);
    });

    if (deleteModal) {
        deleteModal.addEventListener("click", (event) => {
            if (event.target === deleteModal) closeDeleteModal();
        });
    }

    const confirmDeleteBtn = document.getElementById("confirmDeleteBtn");
    if (confirmDeleteBtn) {
        confirmDeleteBtn.addEventListener("click", async () => {
            if (!pendingDeleteId) return;
            const targetId = pendingDeleteId;
            confirmDeleteBtn.disabled = true;
            confirmDeleteBtn.textContent = "Deleting...";

            try {
                await apiRequest(`/api/donors/${encodeURIComponent(targetId)}`, {
                    method: "DELETE",
                });
                const row = donorTableBody.querySelector(`tr[data-donor-id="${CSS.escape(targetId)}"]`);
                if (row) row.remove();
                closeDeleteModal();
                showToast(`Donor ${targetId} deleted from DynamoDB.`);
                await refreshDashboardStats();
            } catch (err) {
                showToast(err.message || "Delete failed.", true);
            } finally {
                confirmDeleteBtn.disabled = false;
                confirmDeleteBtn.textContent = "Delete Record";
            }
        });
    }

    if (donorTableBody) {
        donorTableBody.addEventListener("click", async (event) => {
            const toggleBtn = event.target.closest(".toggle-availability-btn");
            if (toggleBtn) {
                const donorId = toggleBtn.dataset.donorId;
                const currentStatus = toggleBtn.dataset.currentStatus;
                const nextStatus = currentStatus === "Available" ? "Unavailable" : "Available";

                toggleBtn.disabled = true;
                try {
                    await apiRequest(`/api/donors/${encodeURIComponent(donorId)}/availability`, {
                        method: "PATCH",
                        body: JSON.stringify({ availability_status: nextStatus }),
                    });

                    const row = toggleBtn.closest("tr");
                    row.dataset.status = nextStatus;
                    toggleBtn.dataset.currentStatus = nextStatus;
                    toggleBtn.textContent = `Set ${nextStatus === "Available" ? "Unavailable" : "Available"}`;

                    const pill = row.querySelector("[data-status-pill]");
                    if (pill) {
                        pill.textContent = nextStatus;
                        pill.className = `status-pill ${nextStatus === "Available" ? "available" : "unavailable"}`;
                    }

                    applyDashboardFilters();
                    showToast(`Updated ${donorId} to ${nextStatus}.`);
                    await refreshDashboardStats();
                } catch (err) {
                    showToast(err.message || "Failed to update availability.", true);
                } finally {
                    toggleBtn.disabled = false;
                }
                return;
            }

            const deleteBtn = event.target.closest(".delete-donor-btn");
            if (deleteBtn) {
                openDeleteModal(deleteBtn.dataset.donorId, deleteBtn.dataset.donorName);
            }
        });
    }

    function escapeHtml(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    // ------------------------------------------------------------------
    // Interactive Rolling 3D Globe Visualization
    // ------------------------------------------------------------------
    function initRollingGlobe() {
        const canvas = document.getElementById("bloodGlobeCanvas");
        if (!canvas || !canvas.getContext) return;

        const ctx = canvas.getContext("2d");
        const size = 178;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = size * dpr;
        canvas.height = size * dpr;
        canvas.style.width = `${size}px`;
        canvas.style.height = `${size}px`;
        ctx.scale(dpr, dpr);

        const cx = size / 2;
        const cy = size / 2;
        const radius = 72;
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        // Generate Fibonacci sphere surface points for realistic rolling texture
        const surfaceDots = [];
        const totalDots = 170;
        const goldenAngle = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < totalDots; i++) {
            const y = 1 - (i / (totalDots - 1)) * 2;
            const r = Math.sqrt(1 - y * y);
            const theta = goldenAngle * i;
            surfaceDots.push({
                x: Math.cos(theta) * r,
                y,
                z: Math.sin(theta) * r,
            });
        }

        // Major blood network hubs (latitude, longitude in radians)
        const hubs = [
            { lat: 0.65, lon: -1.65, color: "#5EEAD4" },  // North America
            { lat: 0.9, lon: 0.15, color: "#FB7185" },    // Europe
            { lat: 0.35, lon: 1.35, color: "#5EEAD4" },   // South Asia
            { lat: 0.6, lon: 2.25, color: "#FFFFFF" },    // East Asia
            { lat: -0.4, lon: -0.8, color: "#5EEAD4" },  // South America
            { lat: -0.45, lon: 0.45, color: "#FB7185" },  // Africa
            { lat: -0.58, lon: 2.55, color: "#5EEAD4" },  // Oceania
        ].map((h) => ({
            x: Math.cos(h.lat) * Math.cos(h.lon),
            y: Math.sin(h.lat),
            z: Math.cos(h.lat) * Math.sin(h.lon),
            color: h.color,
        }));

        const routes = [
            [0, 1],
            [1, 2],
            [2, 3],
            [0, 4],
            [1, 5],
            [2, 6],
        ];

        let rotY = 0.4;
        let rotX = 0.28;
        let velY = 0.0065;
        let velX = 0;
        let isDragging = false;
        let lastX = 0;
        let lastY = 0;
        let pulseTime = 0;

        canvas.addEventListener("pointerdown", (e) => {
            isDragging = true;
            lastX = e.clientX;
            lastY = e.clientY;
            canvas.setPointerCapture(e.pointerId);
        });

        canvas.addEventListener("pointermove", (e) => {
            if (!isDragging) return;
            const dx = e.clientX - lastX;
            const dy = e.clientY - lastY;
            lastX = e.clientX;
            lastY = e.clientY;
            rotY += dx * 0.01;
            rotX = Math.max(-0.9, Math.min(0.9, rotX + dy * 0.008));
            velY = dx * 0.0022;
            velX = dy * 0.0012;
        });

        const stopDrag = () => {
            isDragging = false;
        };
        canvas.addEventListener("pointerup", stopDrag);
        canvas.addEventListener("pointercancel", stopDrag);

        function project(pt) {
            // Rotate around Y (rolling spin)
            const cosY = Math.cos(rotY);
            const sinY = Math.sin(rotY);
            const x1 = pt.x * cosY - pt.z * sinY;
            const z1 = pt.z * cosY + pt.x * sinY;

            // Tilt around X
            const cosX = Math.cos(rotX);
            const sinX = Math.sin(rotX);
            const y2 = pt.y * cosX - z1 * sinX;
            const z2 = z1 * cosX + pt.y * sinX;

            return {
                x: cx + x1 * radius,
                y: cy - y2 * radius,
                z: z2,
            };
        }

        function drawFrame() {
            ctx.clearRect(0, 0, size, size);

            // Outer atmospheric glow
            const glowGrad = ctx.createRadialGradient(cx - 24, cy - 26, radius * 0.25, cx, cy, radius + 16);
            glowGrad.addColorStop(0, "rgba(20, 184, 166, 0.28)");
            glowGrad.addColorStop(0.7, "rgba(15, 41, 66, 0.72)");
            glowGrad.addColorStop(1, "rgba(9, 27, 46, 0)");
            ctx.beginPath();
            ctx.arc(cx, cy, radius + 15, 0, Math.PI * 2);
            ctx.fillStyle = glowGrad;
            ctx.fill();

            // Globe core sphere
            const sphereGrad = ctx.createRadialGradient(cx - 32, cy - 32, 10, cx, cy, radius);
            sphereGrad.addColorStop(0, "rgba(22, 78, 99, 0.95)");
            sphereGrad.addColorStop(0.55, "rgba(15, 41, 66, 0.96)");
            sphereGrad.addColorStop(1, "rgba(9, 27, 46, 0.98)");
            ctx.beginPath();
            ctx.arc(cx, cy, radius, 0, Math.PI * 2);
            ctx.fillStyle = sphereGrad;
            ctx.fill();

            // Rim highlight
            ctx.lineWidth = 1.4;
            ctx.strokeStyle = "rgba(94, 234, 212, 0.35)";
            ctx.stroke();

            // Latitude grid rings
            ctx.lineWidth = 0.75;
            [-0.55, 0, 0.55].forEach((latY) => {
                const ringR = Math.sqrt(1 - latY * latY);
                ctx.beginPath();
                let started = false;
                for (let s = 0; s <= 48; s++) {
                    const a = (s / 48) * Math.PI * 2;
                    const p = project({
                        x: Math.cos(a) * ringR,
                        y: latY,
                        z: Math.sin(a) * ringR,
                    });
                    if (p.z >= -0.05) {
                        if (!started) {
                            ctx.moveTo(p.x, p.y);
                            started = true;
                        } else {
                            ctx.lineTo(p.x, p.y);
                        }
                    } else {
                        started = false;
                    }
                }
                ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
                ctx.stroke();
            });

            // Rolling meridian lines
            for (let m = 0; m < 6; m++) {
                const lon = (m / 6) * Math.PI;
                ctx.beginPath();
                let started = false;
                for (let s = 0; s <= 40; s++) {
                    const phi = (s / 40) * Math.PI * 2;
                    const p = project({
                        x: Math.sin(phi) * Math.cos(lon),
                        y: Math.cos(phi),
                        z: Math.sin(phi) * Math.sin(lon),
                    });
                    if (p.z >= -0.05) {
                        if (!started) {
                            ctx.moveTo(p.x, p.y);
                            started = true;
                        } else {
                            ctx.lineTo(p.x, p.y);
                        }
                    } else {
                        started = false;
                    }
                }
                ctx.strokeStyle = "rgba(94, 234, 212, 0.14)";
                ctx.stroke();
            }

            // Surface texture dots
            surfaceDots.forEach((dot) => {
                const p = project(dot);
                if (p.z > -0.25) {
                    const alpha = Math.max(0.08, (p.z + 0.35) * 0.42);
                    const dotSize = p.z > 0.2 ? 1.55 : 1.05;
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, dotSize, 0, Math.PI * 2);
                    ctx.fillStyle = `rgba(153, 246, 228, ${alpha.toFixed(2)})`;
                    ctx.fill();
                }
            });

            // Projected hubs & curved network bridge arcs
            const projectedHubs = hubs.map((h) => ({
                proj: project(h),
                color: h.color,
            }));

            routes.forEach(([i, j], idx) => {
                const a = projectedHubs[i].proj;
                const b = projectedHubs[j].proj;
                if (a.z > -0.15 && b.z > -0.15) {
                    const midX = (a.x + b.x) / 2;
                    const midY = (a.y + b.y) / 2;
                    const dist = Math.hypot(b.x - a.x, b.y - a.y);
                    const ctrlX = cx + (midX - cx) * (1 + dist / 240);
                    const ctrlY = cy + (midY - cy) * (1 + dist / 240);

                    ctx.beginPath();
                    ctx.moveTo(a.x, a.y);
                    ctx.quadraticCurveTo(ctrlX, ctrlY, b.x, b.y);
                    ctx.strokeStyle = "rgba(94, 234, 212, 0.42)";
                    ctx.lineWidth = 1.25;
                    ctx.stroke();

                    // Traveling blood-resource pulse packet along each arc
                    const t = (pulseTime * 0.45 + idx * 0.22) % 1;
                    const omt = 1 - t;
                    const px = omt * omt * a.x + 2 * omt * t * ctrlX + t * t * b.x;
                    const py = omt * omt * a.y + 2 * omt * t * ctrlY + t * t * b.y;
                    ctx.beginPath();
                    ctx.arc(px, py, 2.2, 0, Math.PI * 2);
                    ctx.fillStyle = "#FFFFFF";
                    ctx.fill();
                }
            });

            // Glowing hub beacons
            projectedHubs.forEach(({ proj, color }, idx) => {
                if (proj.z > -0.1) {
                    const pulse = (Math.sin(pulseTime * 3.2 + idx) + 1) * 0.5;
                    ctx.beginPath();
                    ctx.arc(proj.x, proj.y, 4 + pulse * 4.5, 0, Math.PI * 2);
                    ctx.strokeStyle =
                        color === "#FB7185"
                            ? `rgba(251, 113, 133, ${(0.55 - pulse * 0.4).toFixed(2)})`
                            : `rgba(94, 234, 212, ${(0.55 - pulse * 0.4).toFixed(2)})`;
                    ctx.lineWidth = 1.2;
                    ctx.stroke();

                    ctx.beginPath();
                    ctx.arc(proj.x, proj.y, 3.1, 0, Math.PI * 2);
                    ctx.fillStyle = color;
                    ctx.fill();
                }
            });
        }

        function animate() {
            if (!isDragging) {
                rotY += velY;
                rotX = Math.max(-0.85, Math.min(0.85, rotX + velX));
                // Smoothly settle back to steady rolling speed
                velY += (0.0065 - velY) * 0.03;
                velX *= 0.92;
            }
            pulseTime += 0.016;
            drawFrame();
            requestAnimationFrame(animate);
        }

        drawFrame();
        if (!reducedMotion) {
            requestAnimationFrame(animate);
        }
    }

    // ------------------------------------------------------------------
    // Scroll Reveal & Numeric Counter Animations
    // ------------------------------------------------------------------
    function initScrollReveals() {
        const targets = document.querySelectorAll(
            ".feature-card, .arch-item, .compatibility-card, .donor-card, .kpi-card, .panel-card"
        );
        if (!targets.length) return;

        if (
            window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
            !("IntersectionObserver" in window)
        ) {
            return;
        }

        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        entry.target.classList.add("is-visible");
                        observer.unobserve(entry.target);
                    }
                });
            },
            { threshold: 0.12 }
        );

        targets.forEach((el, idx) => {
            el.classList.add("reveal");
            el.style.transitionDelay = `${(idx % 4) * 55}ms`;
            observer.observe(el);
        });
    }

    function initCounterAnimations() {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        document.querySelectorAll("[data-count]").forEach((el) => {
            const target = Number.parseInt(el.dataset.count, 10);
            if (!Number.isFinite(target) || target <= 0) return;
            const duration = 700;
            const start = performance.now();
            function tick(now) {
                const progress = Math.min((now - start) / duration, 1);
                const eased = 1 - Math.pow(1 - progress, 3);
                el.textContent = String(Math.round(target * eased));
                if (progress < 1) {
                    requestAnimationFrame(tick);
                }
            }
            requestAnimationFrame(tick);
        });
    }

    // ------------------------------------------------------------------
    // Full-Site Background Live Vitals Trend & Interactive Cursor FX
    // ------------------------------------------------------------------
    function initBackgroundVitalsAndCursor() {
        const canvas = document.getElementById("bgVitalsCanvas");
        const cursorGlow = document.getElementById("cursorGlow");
        const cursorRing = document.getElementById("cursorRing");
        const hrEl = document.getElementById("liveHrValue");
        const spo2El = document.getElementById("liveSpo2Value");
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const hasFinePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

        if (!canvas || !canvas.getContext) return;
        const ctx = canvas.getContext("2d");

        let vw = window.innerWidth;
        let vh = window.innerHeight;
        let dpr = Math.min(window.devicePixelRatio || 1, 2);

        function resizeBg() {
            vw = window.innerWidth;
            vh = window.innerHeight;
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = vw * dpr;
            canvas.height = vh * dpr;
            canvas.style.width = `${vw}px`;
            canvas.style.height = `${vh}px`;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        resizeBg();
        window.addEventListener("resize", resizeBg);

        // Cursor state with smooth spring interpolation & movement pulse energy
        const pointer = {
            x: vw * 0.5,
            y: vh * 0.35,
            smoothX: vw * 0.5,
            smoothY: vh * 0.35,
            active: false,
            vx: 0,
            vy: 0,
            energy: 0,
        };

        const ripples = [];
        const pulseImpulses = [];
        let lastImpulseAt = 0;

        function spawnPulseImpulse(x, y, strength = 1) {
            pulseImpulses.push({
                x,
                y,
                strength: Math.min(1.6, Math.max(0.4, strength)),
                age: 0,
            });
            if (pulseImpulses.length > 10) {
                pulseImpulses.shift();
            }
        }

        const nodes = Array.from({ length: 28 }, (_, idx) => ({
            x: ((idx * 137.5) % 100) / 100,
            y: ((idx * 61.8) % 100) / 100,
            vx: (Math.sin(idx) * 0.00025),
            vy: (Math.cos(idx * 1.7) * 0.00025),
            r: 1.5 + (idx % 3) * 0.65,
        }));

        if (!reducedMotion) {
            window.addEventListener("pointermove", (e) => {
                pointer.vx = e.clientX - pointer.x;
                pointer.vy = e.clientY - pointer.y;
                pointer.x = e.clientX;
                pointer.y = e.clientY;
                const speed = Math.hypot(pointer.vx, pointer.vy);
                pointer.energy = Math.min(1.35, pointer.energy + Math.min(0.45, speed * 0.018));

                const now = performance.now();
                if (speed > 6 && now - lastImpulseAt > 90) {
                    spawnPulseImpulse(e.clientX, e.clientY, Math.min(1.4, 0.5 + speed * 0.02));
                    lastImpulseAt = now;
                }

                if (!pointer.active) {
                    pointer.smoothX = e.clientX;
                    pointer.smoothY = e.clientY;
                    pointer.active = true;
                }
            });

            window.addEventListener("pointerdown", (e) => {
                pointer.energy = 1.4;
                spawnPulseImpulse(e.clientX, e.clientY, 1.5);
                ripples.push({
                    x: e.clientX,
                    y: e.clientY,
                    radius: 8,
                    alpha: 0.78,
                });
            });

            document.addEventListener("mouseleave", () => {
                pointer.active = false;
            });
        }

        // 3D Depth Pulse Ribbons (back-to-front Z layers)
        const ribbonLayers = [
            { z: 0.85, baseY: -36, amp: 24, freq: 0.011, speed: 0.72, shift: 4.0, stroke: "rgba(129, 140, 248, 0.28)", glow: "rgba(129, 140, 248, 0.45)", fill: "rgba(129, 140, 248, 0.04)" },
            { z: 0.62, baseY: -12, amp: 28, freq: 0.013, speed: 0.88, shift: 2.6, stroke: "rgba(56, 189, 248, 0.34)", glow: "rgba(56, 189, 248, 0.52)", fill: "rgba(56, 189, 248, 0.05)" },
            { z: 0.40, baseY: 16,  amp: 34, freq: 0.015, speed: 1.05, shift: 1.3, stroke: "rgba(245, 158, 11, 0.32)",  glow: "rgba(245, 158, 11, 0.5)",  fill: "rgba(245, 158, 11, 0.045)" },
            { z: 0.20, baseY: 44,  amp: 40, freq: 0.012, speed: 1.22, shift: 0.4, stroke: "rgba(20, 184, 166, 0.48)",  glow: "rgba(94, 234, 212, 0.72)", fill: "rgba(20, 184, 166, 0.09)" },
            { z: 0.04, baseY: 74,  amp: 46, freq: 0.010, speed: 1.38, shift: 5.1, stroke: "rgba(94, 234, 212, 0.56)",  glow: "rgba(103, 232, 249, 0.8)", fill: "rgba(94, 234, 212, 0.1)" },
        ];

        let phase = 0;

        function project3D(wx, wy, wz) {
            const camShiftX = pointer.active ? ((pointer.smoothX / vw) - 0.5) * 90 : 0;
            const camShiftY = pointer.active ? ((pointer.smoothY / vh) - 0.5) * 55 : 0;
            const perspective = 1 / (1 + wz * 1.45);
            const cx = vw * 0.5;
            const cy = vh * 0.44;
            return {
                x: cx + (wx - camShiftX * wz) * perspective,
                y: cy + (wy - camShiftY * wz) * perspective + wz * 42,
                scale: perspective,
            };
        }

        function draw3DPerspectiveGrid() {
            ctx.lineWidth = 1;
            const halfW = vw * 0.95;
            const floorY = 125;

            for (let gx = -6; gx <= 6; gx++) {
                const wx = (gx / 6) * halfW;
                const pNear = project3D(wx, floorY, 0.02);
                const pFar = project3D(wx, floorY, 0.98);
                ctx.beginPath();
                ctx.moveTo(pNear.x, pNear.y);
                ctx.lineTo(pFar.x, pFar.y);
                ctx.strokeStyle = "rgba(94, 234, 212, 0.075)";
                ctx.stroke();
            }

            const zScroll = (phase * 0.12) % 0.16;
            for (let gz = 0; gz < 7; gz++) {
                const wz = Math.min(0.98, 0.04 + gz * 0.16 - zScroll);
                if (wz <= 0.02) continue;
                const pL = project3D(-halfW, floorY, wz);
                const pR = project3D(halfW, floorY, wz);
                ctx.beginPath();
                ctx.moveTo(pL.x, pL.y);
                ctx.lineTo(pR.x, pR.y);
                ctx.strokeStyle = `rgba(148, 163, 184, ${(0.09 * (1 - wz * 0.65)).toFixed(3)})`;
                ctx.stroke();
            }
        }

        function draw3DPulseRibbon(cfg, layerIdx) {
            const segments = Math.max(60, Math.floor(vw / 20));
            const halfW = vw * 0.92;
            const points = [];
            const floorRefs = [];
            const dynamicAmp = cfg.amp + pointer.energy * 48;

            const pointerWorldX = pointer.active
                ? (pointer.smoothX - vw * 0.5) * (1 + cfg.z * 1.45)
                : 0;

            for (let i = 0; i <= segments; i++) {
                const wx = -halfW + (i / segments) * (halfW * 2);
                const nx = wx * cfg.freq + phase * cfg.speed + cfg.shift;

                let wy =
                    cfg.baseY +
                    Math.sin(nx) * dynamicAmp +
                    Math.cos(nx * 1.85 - phase * 0.65) * (dynamicAmp * 0.42) +
                    Math.sin(nx * 3.3 + layerIdx) * (dynamicAmp * 0.18);

                const sweepPos = ((phase * 280 + layerIdx * 240) % (halfW * 2)) - halfW;
                const sweepDist = (wx - sweepPos) / 95;
                if (Math.abs(sweepDist) < 2.2) {
                    const qrs = Math.exp(-sweepDist * sweepDist * 2.4) * Math.sin(sweepDist * Math.PI * 2.2);
                    wy -= qrs * (42 + pointer.energy * 44);
                }

                for (let k = 0; k < pulseImpulses.length; k++) {
                    const imp = pulseImpulses[k];
                    const impWorldX = (imp.x - vw * 0.5) * (1 + cfg.z * 1.45);
                    const spread = 85 + imp.age * 11;
                    const distX = wx - impWorldX;
                    if (Math.abs(distX) < spread) {
                        const norm = distX / spread;
                        const env = Math.exp(-norm * norm * 4.5) * Math.max(0, 1 - imp.age / 48);
                        const ecg3D = Math.sin(norm * Math.PI * 3.4 - imp.age * 0.3 + layerIdx * 0.65);
                        wy += ecg3D * 78 * imp.strength * env;
                    }
                }

                if (pointer.active) {
                    const dist = Math.abs(wx - pointerWorldX);
                    if (dist < 280) {
                        const falloff = 1 - dist / 280;
                        wy += Math.sin((wx - pointerWorldX) * 0.038 - phase * 4.8 + layerIdx) * 42 * falloff * (0.45 + pointer.energy);
                    }
                }

                points.push(project3D(wx, wy, cfg.z));
                floorRefs.push(project3D(wx, cfg.baseY + 95, cfg.z));
            }

            ctx.lineWidth = Math.max(1, 1.8 * (1 - cfg.z * 0.5));
            for (let i = 2; i < points.length - 2; i += 3) {
                const p = points[i];
                const f = floorRefs[i];
                if (f.y > p.y + 8) {
                    ctx.beginPath();
                    ctx.moveTo(p.x, p.y);
                    ctx.lineTo(p.x, p.y + (f.y - p.y) * 0.35);
                    ctx.strokeStyle = cfg.fill;
                    ctx.stroke();
                }
            }

            const topY = points.reduce((acc, p) => Math.min(acc, p.y), vh);
            const grad = ctx.createLinearGradient(0, topY, 0, vh);
            grad.addColorStop(0, cfg.fill);
            grad.addColorStop(0.55, "rgba(15, 41, 66, 0)");

            ctx.beginPath();
            ctx.moveTo(points[0].x, floorRefs[0].y);
            points.forEach((p, idx) => {
                if (idx === 0) {
                    ctx.lineTo(p.x, p.y);
                } else {
                    const prev = points[idx - 1];
                    ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + p.x) / 2, (prev.y + p.y) / 2);
                }
            });
            ctx.lineTo(points[points.length - 1].x, floorRefs[floorRefs.length - 1].y);
            ctx.closePath();
            ctx.fillStyle = grad;
            ctx.fill();

            ctx.save();
            ctx.beginPath();
            points.forEach((p, idx) => {
                if (idx === 0) {
                    ctx.moveTo(p.x, p.y);
                } else {
                    const prev = points[idx - 1];
                    ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + p.x) / 2, (prev.y + p.y) / 2);
                }
            });
            ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
            ctx.strokeStyle = cfg.stroke;
            ctx.lineWidth = (2.3 + pointer.energy * 0.75) * (1 - cfg.z * 0.32);
            ctx.shadowColor = cfg.glow;
            ctx.shadowBlur = (11 + pointer.energy * 9) * (1 - cfg.z * 0.35);
            ctx.stroke();
            ctx.restore();
        }

        function drawInteractiveParticlesAndRipples() {
            nodes.forEach((n, idx) => {
                n.x = (n.x + n.vx + 1) % 1;
                n.y = (n.y + n.vy + 1) % 1;
                const wz = 0.1 + (idx % 5) * 0.18;
                const p3 = project3D((n.x - 0.5) * vw * 1.4, (n.y - 0.5) * vh * 0.9, wz);
                const px = p3.x;
                const py = p3.y;

                ctx.beginPath();
                ctx.arc(px, py, n.r * p3.scale * 1.35, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(94, 234, 212, ${(0.36 * p3.scale).toFixed(2)})`;
                ctx.fill();

                if (pointer.active) {
                    const dist = Math.hypot(px - pointer.smoothX, py - pointer.smoothY);
                    if (dist < 185) {
                        const alpha = (1 - dist / 185) * 0.45;
                        ctx.beginPath();
                        ctx.moveTo(px, py);
                        ctx.lineTo(pointer.smoothX, pointer.smoothY);
                        ctx.strokeStyle = `rgba(20, 184, 166, ${alpha.toFixed(2)})`;
                        ctx.lineWidth = 1;
                        ctx.stroke();
                    }
                }
            });

            for (let i = ripples.length - 1; i >= 0; i--) {
                const rip = ripples[i];
                rip.radius += 3.8;
                rip.alpha *= 0.94;
                if (rip.alpha < 0.03) {
                    ripples.splice(i, 1);
                    continue;
                }
                ctx.beginPath();
                ctx.ellipse(rip.x, rip.y, rip.radius, rip.radius * 0.56, 0, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(94, 234, 212, ${rip.alpha.toFixed(2)})`;
                ctx.lineWidth = 1.8;
                ctx.stroke();
            }
        }

        function renderFrame() {
            pointer.energy *= 0.94;
            for (let i = pulseImpulses.length - 1; i >= 0; i--) {
                pulseImpulses[i].age += 1;
                if (pulseImpulses[i].age >= 48) {
                    pulseImpulses.splice(i, 1);
                }
            }

            if (pointer.active) {
                pointer.smoothX += (pointer.x - pointer.smoothX) * 0.48;
                pointer.smoothY += (pointer.y - pointer.smoothY) * 0.48;
            }

            ctx.clearRect(0, 0, vw, vh);
            draw3DPerspectiveGrid();
            ribbonLayers.forEach((cfg, idx) => draw3DPulseRibbon(cfg, idx));
            drawInteractiveParticlesAndRipples();

            if (hrEl) {
                const hr = Math.round(72 + Math.sin(phase * 1.9) * (3 + pointer.energy * 8));
                hrEl.textContent = String(hr);
            }
            if (spo2El) {
                const spo2 = Math.round(98 + Math.cos(phase * 1.2) * 1);
                spo2El.textContent = `${Math.min(100, Math.max(97, spo2))}%`;
            }
        }

        function tick() {
            phase += 0.02 + pointer.energy * 0.028;
            renderFrame();
            requestAnimationFrame(tick);
        }

        renderFrame();
        if (!reducedMotion) {
            requestAnimationFrame(tick);
        }

        return {
            boostAt(x, y, strength = 1.25) {
                if (reducedMotion) return;
                pointer.energy = Math.min(1.4, pointer.energy + 0.55);
                spawnPulseImpulse(x, y, strength);
                ripples.push({ x, y, radius: 8, alpha: 0.72 });
            },
        };
    }

    // ------------------------------------------------------------------
    // Interactive Icon Touch / Hover / Select Scale-Up Animations
    // ------------------------------------------------------------------
    function initInteractiveIconEffects(bgPulseApi) {
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

        const iconSelector = [
            ".brand-logo",
            ".feature-icon",
            ".arch-badge",
            ".bg-chip",
            ".blood-pill",
            ".blood-badge",
            ".trust-pill",
            ".vital-chip",
            ".live-chip",
            ".auth-badge",
            ".globe-overlay-badge",
            ".heart-holo-stage",
            ".globe-stage",
            ".btn",
            ".nav-link",
        ].join(", ");

        const triggerTouchPop = (target, persistSelect) => {
            if (!target) return;
            const rect = target.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;

            target.classList.add("is-icon-touched");
            if (persistSelect) {
                target.classList.remove("is-icon-selected");
                void target.offsetWidth;
                target.classList.add("is-icon-selected");
                setTimeout(() => target.classList.remove("is-icon-selected"), 480);
            }

            if (bgPulseApi && typeof bgPulseApi.boostAt === "function") {
                bgPulseApi.boostAt(cx, cy, persistSelect ? 1.45 : 0.95);
            }
        };

        document.addEventListener("pointerover", (e) => {
            const target = e.target.closest(iconSelector);
            if (!target) return;
            if (e.relatedTarget && target.contains(e.relatedTarget)) return;
            triggerTouchPop(target, false);
        });

        document.addEventListener("pointerout", (e) => {
            const target = e.target.closest(iconSelector);
            if (!target) return;
            if (e.relatedTarget && target.contains(e.relatedTarget)) return;
            target.classList.remove("is-icon-touched");
        });

        document.addEventListener("pointerdown", (e) => {
            const target = e.target.closest(iconSelector);
            if (!target) return;
            triggerTouchPop(target, true);
        });
    }

    // ------------------------------------------------------------------
    // 3D Interactive Perspective Tilt Interface
    // ------------------------------------------------------------------
    function init3DTiltInterface() {
        if (
            window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
            !window.matchMedia("(hover: hover) and (pointer: fine)").matches
        ) {
            return;
        }

        const targets = document.querySelectorAll(
            "[data-tilt-3d], .feature-card, .donor-card, .kpi-card, .compatibility-card"
        );

        targets.forEach((el) => {
            el.classList.add("tilt-3d-surface");
            const intensity = Number.parseFloat(el.dataset.tiltIntensity || "7");

            el.addEventListener("pointermove", (e) => {
                // Allow dragging the globe freely without fighting tilt
                if (e.target && e.target.id === "bloodGlobeCanvas" && e.buttons === 1) {
                    return;
                }
                const rect = el.getBoundingClientRect();
                if (!rect.width || !rect.height) return;

                const px = (e.clientX - rect.left) / rect.width;
                const py = (e.clientY - rect.top) / rect.height;
                const rotY = (px - 0.5) * intensity * 2;
                const rotX = (0.5 - py) * intensity * 2;

                el.style.setProperty("--glare-x", `${(px * 100).toFixed(1)}%`);
                el.style.setProperty("--glare-y", `${(py * 100).toFixed(1)}%`);
                el.style.transform = `perspective(1000px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateY(-3px)`;
            });

            el.addEventListener("pointerleave", () => {
                el.style.transform = "";
            });
        });
    }

    // ------------------------------------------------------------------
    // Zero-Lag Fast Interactive Cursor Ring & Smooth Halo
    // ------------------------------------------------------------------
    function initFastCursorTracker() {
        const cursorGlow = document.getElementById("cursorGlow");
        const cursorRing = document.getElementById("cursorRing");
        if (!cursorGlow && !cursorRing) return;
        if (
            window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
            !window.matchMedia("(hover: hover) and (pointer: fine)").matches
        ) {
            return;
        }

        let targetX = window.innerWidth * 0.5;
        let targetY = window.innerHeight * 0.5;
        let glowX = targetX;
        let glowY = targetY;
        let visible = false;

        window.addEventListener(
            "pointermove",
            (e) => {
                targetX = e.clientX;
                targetY = e.clientY;
                if (!visible) {
                    glowX = targetX;
                    glowY = targetY;
                    visible = true;
                    if (cursorGlow) cursorGlow.style.opacity = "1";
                    if (cursorRing) cursorRing.style.opacity = "1";
                }
                // Lock ring 1:1 immediately to pointer for crisp, zero-lag speed
                if (cursorRing) {
                    cursorRing.style.transform = `translate3d(${targetX}px, ${targetY}px, 0) translate(-50%, -50%)`;
                    const interactive = e.target.closest(
                        "a, button, input, select, .btn, .globe-canvas, .feature-icon, .arch-badge, .blood-pill, .bg-chip, [data-tilt-3d]"
                    );
                    cursorRing.classList.toggle("is-hovering", Boolean(interactive));
                }
            },
            { passive: true }
        );

        window.addEventListener("pointerdown", () => {
            if (cursorRing) cursorRing.classList.add("is-clicking");
        });
        window.addEventListener("pointerup", () => {
            if (cursorRing) cursorRing.classList.remove("is-clicking");
        });
        document.addEventListener("mouseleave", () => {
            visible = false;
            if (cursorGlow) cursorGlow.style.opacity = "0";
            if (cursorRing) cursorRing.style.opacity = "0";
        });

        function followGlow() {
            if (visible && cursorGlow) {
                glowX += (targetX - glowX) * 0.45;
                glowY += (targetY - glowY) * 0.45;
                cursorGlow.style.transform = `translate3d(${glowX}px, ${glowY}px, 0) translate(-50%, -50%)`;
            }
            requestAnimationFrame(followGlow);
        }
        requestAnimationFrame(followGlow);
    }

    // ------------------------------------------------------------------
    // 3D Glossy Crimson Blood Droplets & Rising / Dissolving Liquid Pool
    // ------------------------------------------------------------------
    function initBloodDrop3DLogin() {
        const toggleBtn = document.getElementById("toggleLoginPassword");
        const passwordInput = document.getElementById("loginPassword");
        if (toggleBtn && passwordInput) {
            toggleBtn.addEventListener("click", () => {
                const isMasked = passwordInput.type === "password";
                passwordInput.type = isMasked ? "text" : "password";
                toggleBtn.textContent = isMasked ? "Hide" : "Show";
                toggleBtn.setAttribute("aria-label", isMasked ? "Hide password" : "Show password");
            });
        }

        // Mode switcher: Sign In | Register New User
        const tabSignIn = document.getElementById("tabSignIn");
        const tabRegister = document.getElementById("tabRegister");
        const loginFormEl = document.getElementById("login3DForm");
        const registerFormEl = document.getElementById("registerUserForm");
        const titleEl = document.getElementById("login3DTitle");

        function switchAuthTab(mode) {
            const isRegister = mode === "register";
            if (tabSignIn) {
                tabSignIn.classList.toggle("active", !isRegister);
                tabSignIn.setAttribute("aria-selected", String(!isRegister));
            }
            if (tabRegister) {
                tabRegister.classList.toggle("active", isRegister);
                tabRegister.setAttribute("aria-selected", String(isRegister));
            }
            if (loginFormEl) loginFormEl.hidden = isRegister;
            if (registerFormEl) registerFormEl.hidden = !isRegister;
            if (titleEl) {
                titleEl.textContent = isRegister ? "Create User Account" : "Sign In to BloodBridge";
            }
        }

        if (tabSignIn) {
            tabSignIn.addEventListener("click", () => switchAuthTab("login"));
        }
        if (tabRegister) {
            tabRegister.addEventListener("click", () => switchAuthTab("register"));
        }

        const canvas = document.getElementById("bloodDrop3DCanvas");
        if (!canvas || !canvas.getContext) return;
        const ctx = canvas.getContext("2d");
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        let vw = window.innerWidth;
        let vh = window.innerHeight;
        let dpr = Math.min(window.devicePixelRatio || 1, 2);

        const colCount = 96;
        const cols = Array.from({ length: colCount }, () => ({ h: 0, v: 0 }));

        function resize() {
            vw = window.innerWidth;
            vh = window.innerHeight;
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = vw * dpr;
            canvas.height = vh * dpr;
            canvas.style.width = `${vw}px`;
            canvas.style.height = `${vh}px`;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
        resize();
        window.addEventListener("resize", resize);

        let poolDepth = 22;
        const minPoolDepth = 16;
        let dissolving = false;
        let dissolveAlpha = 1;
        let ambientPhase = 0;

        const droplets = [];
        const splashes = [];
        const ripples = [];
        const dissolveMist = [];

        function spawnDroplet(startY = null) {
            const z = 0.35 + Math.random() * 0.75; // 3D depth scale
            const r = (6 + Math.random() * 8) * z;
            droplets.push({
                x: Math.random() * vw,
                y: startY !== null ? startY : -20 - Math.random() * (vh * 0.45),
                vy: (2.2 + Math.random() * 2.5) * z,
                gravity: 0.085 * z,
                radius: r,
                z,
                wobblePhase: Math.random() * Math.PI * 2,
                trail: [],
            });
        }

        for (let i = 0; i < 20; i++) {
            spawnDroplet(Math.random() * vh * 0.72);
        }

        function triggerSplash(x, surfaceY, force, radius) {
            const colIdx = Math.max(0, Math.min(colCount - 1, Math.floor((x / vw) * colCount)));
            cols[colIdx].v += force * 1.9;
            if (colIdx > 0) cols[colIdx - 1].v += force * 0.9;
            if (colIdx < colCount - 1) cols[colIdx + 1].v += force * 0.9;

            // Expanding 3D elliptical ripple on pool surface
            ripples.push({
                x,
                y: surfaceY + 2,
                rx: radius * 1.4,
                ry: radius * 0.42,
                alpha: 0.75,
                speed: 1.9 + force * 0.2,
            });

            // Glossy crimson splash micro-droplets bursting upward
            const count = 6 + Math.floor(Math.random() * 5);
            for (let i = 0; i < count; i++) {
                const angle = -Math.PI * (0.15 + Math.random() * 0.7);
                const spd = 2.1 + Math.random() * (3.6 + force * 0.4);
                splashes.push({
                    x,
                    y: surfaceY,
                    vx: Math.cos(angle) * spd,
                    vy: Math.sin(angle) * spd,
                    r: 1.6 + Math.random() * 2.6,
                    alpha: 0.95,
                });
            }
        }

        // Interactive click & hover ripples on the blood pool
        window.addEventListener("pointerdown", (e) => {
            if (reducedMotion) return;
            const surfaceY = vh - poolDepth;
            if (e.clientY > surfaceY - 80) {
                triggerSplash(e.clientX, surfaceY, 7.5, 14);
            } else {
                // Spawn extra glossy drop from click point
                droplets.push({
                    x: e.clientX,
                    y: e.clientY,
                    vy: 2.5,
                    gravity: 0.11,
                    radius: 10.5,
                    z: 1.05,
                    wobblePhase: 0,
                    trail: [],
                });
            }
        });

        function drawGlossyDroplet(d) {
            const r = d.radius;
            const x = d.x + Math.sin(d.wobblePhase) * 0.8;
            const y = d.y;
            const tipY = y - r * 2.15;

            ctx.save();
            // Soft crimson 3D glow aura
            ctx.shadowColor = "rgba(225, 29, 72, 0.55)";
            ctx.shadowBlur = 12 * d.z;

            // Teardrop silhouette
            ctx.beginPath();
            ctx.moveTo(x, tipY);
            ctx.bezierCurveTo(x + r * 0.35, y - r * 0.95, x + r, y - r * 0.3, x + r, y + r * 0.25);
            ctx.arc(x, y + r * 0.25, r, 0, Math.PI, false);
            ctx.bezierCurveTo(x - r, y - r * 0.3, x - r * 0.35, y - r * 0.95, x, tipY);
            ctx.closePath();

            // 3D volumetric radial gradient
            const grad = ctx.createRadialGradient(x - r * 0.34, y - r * 0.12, r * 0.1, x, y + r * 0.15, r * 1.45);
            grad.addColorStop(0, "#FDA4AF");
            grad.addColorStop(0.28, "#E11D48");
            grad.addColorStop(0.72, "#881337");
            grad.addColorStop(1, "#4C0519");
            ctx.fillStyle = grad;
            ctx.fill();

            // Crisp glossy rim
            ctx.lineWidth = 0.8;
            ctx.strokeStyle = "rgba(253, 164, 175, 0.42)";
            ctx.stroke();
            ctx.restore();

            // Specular white catchlight on upper-left curvature
            ctx.save();
            ctx.translate(x - r * 0.36, y + r * 0.05);
            ctx.rotate(-0.35);
            ctx.beginPath();
            ctx.ellipse(0, 0, r * 0.19, r * 0.42, 0, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(255, 255, 255, 0.68)";
            ctx.fill();
            ctx.restore();
        }

        function drawRisingDissolvingPool() {
            const maxDepth = Math.min(185, vh * 0.24);

            // Spring-damper wave physics
            const tension = 0.026;
            const dampening = 0.04;
            const spread = 0.24;

            for (let i = 0; i < colCount; i++) {
                const force = -tension * cols[i].h - dampening * cols[i].v;
                cols[i].v += force;
                cols[i].h += cols[i].v;
            }

            const leftDeltas = new Array(colCount).fill(0);
            const rightDeltas = new Array(colCount).fill(0);
            for (let pass = 0; pass < 2; pass++) {
                for (let i = 0; i < colCount; i++) {
                    if (i > 0) {
                        leftDeltas[i] = spread * (cols[i].h - cols[i - 1].h);
                        cols[i - 1].v += leftDeltas[i];
                    }
                    if (i < colCount - 1) {
                        rightDeltas[i] = spread * (cols[i].h - cols[i + 1].h);
                        cols[i + 1].v += rightDeltas[i];
                    }
                }
                for (let i = 0; i < colCount; i++) {
                    if (i > 0) cols[i - 1].h += leftDeltas[i];
                    if (i < colCount - 1) cols[i + 1].h += rightDeltas[i];
                }
            }

            if (!dissolving && poolDepth >= maxDepth) {
                dissolving = true;
            }
            if (dissolving) {
                poolDepth -= 0.26;
                dissolveAlpha = Math.max(0.38, 0.38 + (poolDepth - minPoolDepth) / (maxDepth - minPoolDepth) * 0.62);
                if (Math.random() < 0.42) {
                    dissolveMist.push({
                        x: Math.random() * vw,
                        y: vh - poolDepth + Math.random() * 14,
                        vy: -0.6 - Math.random() * 1.1,
                        vx: (Math.random() - 0.5) * 0.6,
                        r: 2 + Math.random() * 4.5,
                        alpha: 0.55,
                    });
                }
                if (poolDepth <= minPoolDepth + 2) {
                    dissolving = false;
                    dissolveAlpha = 1;
                }
            } else {
                dissolveAlpha = Math.min(1, dissolveAlpha + 0.02);
            }

            const surfaceBaseY = vh - poolDepth;
            const surfacePts = [];
            for (let i = 0; i < colCount; i++) {
                const x = (i / (colCount - 1)) * vw;
                const ambientWave =
                    Math.sin(x * 0.014 + ambientPhase) * 4.5 +
                    Math.cos(x * 0.025 - ambientPhase * 1.3) * 2.5;
                surfacePts.push({
                    x,
                    y: surfaceBaseY + cols[i].h + ambientWave,
                });
            }

            // Deep 3D crimson liquid pool body
            ctx.save();
            ctx.globalAlpha = dissolveAlpha;
            const poolGrad = ctx.createLinearGradient(0, surfaceBaseY - 12, 0, vh);
            poolGrad.addColorStop(0, "rgba(225, 29, 72, 0.88)");
            poolGrad.addColorStop(0.35, "rgba(136, 19, 55, 0.94)");
            poolGrad.addColorStop(1, "rgba(56, 4, 20, 0.98)");

            ctx.beginPath();
            ctx.moveTo(0, vh);
            surfacePts.forEach((p, idx) => {
                if (idx === 0) {
                    ctx.lineTo(p.x, p.y);
                } else {
                    const prev = surfacePts[idx - 1];
                    ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + p.x) / 2, (prev.y + p.y) / 2);
                }
            });
            ctx.lineTo(vw, surfacePts[surfacePts.length - 1].y);
            ctx.lineTo(vw, vh);
            ctx.closePath();
            ctx.fillStyle = poolGrad;
            ctx.fill();

            // Glossy meniscus highlight along liquid crest
            ctx.beginPath();
            surfacePts.forEach((p, idx) => {
                if (idx === 0) {
                    ctx.moveTo(p.x, p.y);
                } else {
                    const prev = surfacePts[idx - 1];
                    ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + p.x) / 2, (prev.y + p.y) / 2);
                }
            });
            ctx.strokeStyle = "rgba(253, 164, 175, 0.72)";
            ctx.lineWidth = 2.2;
            ctx.shadowColor = "rgba(244, 63, 94, 0.8)";
            ctx.shadowBlur = 14;
            ctx.stroke();
            ctx.restore();

            // Dissolving crimson mist particles evaporating from surface
            for (let i = dissolveMist.length - 1; i >= 0; i--) {
                const m = dissolveMist[i];
                m.x += m.vx;
                m.y += m.vy;
                m.r *= 1.008;
                m.alpha *= 0.965;
                if (m.alpha < 0.03) {
                    dissolveMist.splice(i, 1);
                    continue;
                }
                ctx.beginPath();
                ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(244, 63, 94, ${m.alpha.toFixed(2)})`;
                ctx.fill();
            }
        }

        function step() {
            ctx.clearRect(0, 0, vw, vh);
            ambientPhase += 0.032;

            const surfaceBaseY = vh - poolDepth;

            // Update & draw falling droplets
            for (let i = droplets.length - 1; i >= 0; i--) {
                const d = droplets[i];
                d.vy += d.gravity;
                d.y += d.vy;
                d.wobblePhase += 0.06;

                drawGlossyDroplet(d);

                if (d.y + d.radius >= surfaceBaseY) {
                    triggerSplash(d.x, surfaceBaseY, Math.min(9, d.vy * 0.75), d.radius);
                    if (!dissolving) {
                        poolDepth = Math.min(vh * 0.25, poolDepth + d.radius * 0.14);
                    }
                    droplets.splice(i, 1);
                    spawnDroplet();
                }
            }

            drawRisingDissolvingPool();

            // Draw elliptical 3D surface ripples
            for (let i = ripples.length - 1; i >= 0; i--) {
                const r = ripples[i];
                r.rx += r.speed;
                r.ry += r.speed * 0.28;
                r.alpha *= 0.93;
                if (r.alpha < 0.03) {
                    ripples.splice(i, 1);
                    continue;
                }
                ctx.beginPath();
                ctx.ellipse(r.x, r.y, r.rx, r.ry, 0, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(253, 164, 175, ${r.alpha.toFixed(2)})`;
                ctx.lineWidth = 1.4;
                ctx.stroke();
            }

            // Draw splash droplets
            for (let i = splashes.length - 1; i >= 0; i--) {
                const s = splashes[i];
                s.vy += 0.22;
                s.x += s.vx;
                s.y += s.vy;
                s.alpha *= 0.96;

                ctx.beginPath();
                ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(251, 113, 133, ${s.alpha.toFixed(2)})`;
                ctx.fill();

                if (s.y >= vh - poolDepth + 8 || s.alpha < 0.05) {
                    splashes.splice(i, 1);
                }
            }

            requestAnimationFrame(step);
        }

        if (reducedMotion) {
            drawRisingDissolvingPool();
            droplets.slice(0, 10).forEach(drawGlossyDroplet);
        } else {
            requestAnimationFrame(step);
        }
    }

    initRollingGlobe();
    initFastCursorTracker();
    const bgPulseApi = initBackgroundVitalsAndCursor();
    initBloodDrop3DLogin();
    initInteractiveIconEffects(bgPulseApi);
    init3DTiltInterface();
    initScrollReveals();
    initCounterAnimations();
})();
