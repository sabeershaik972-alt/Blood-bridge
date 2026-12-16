"""BloodBridge - Optimizing Blood Resources Using AWS EC2, DynamoDB, and IAM.

Main Flask application providing public donor registration, blood availability
search with authorized contact protection, and a role-protected Admin Dashboard.
"""

from __future__ import annotations

import argparse
import hmac
import logging
import os
import re
import secrets
from functools import wraps
from typing import Any, Callable

from dotenv import load_dotenv
from flask import (
    Flask,
    abort,
    flash,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)
from werkzeug.security import check_password_hash, generate_password_hash

from database import (
    DatabaseError,
    DonorNotFoundError,
    DuplicateDonorError,
    DuplicateUserError,
    VALID_AVAILABILITY_STATUSES,
    VALID_BLOOD_GROUPS,
    get_repository,
)

load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("bloodbridge")

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
NAME_REGEX = re.compile(r"^[A-Za-z][A-Za-z\s.'-]{1,99}$")
CITY_REGEX = re.compile(r"^[A-Za-z][A-Za-z\s.'-]{1,79}$")
PHONE_REGEX = re.compile(r"^\+?[0-9][0-9\s()-]{8,18}[0-9]$")
USERNAME_REGEX = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$")


def create_app() -> Flask:
    """Create and configure the Flask application instance."""
    app = Flask(__name__)

    secret_key = os.getenv("FLASK_SECRET_KEY", "").strip()
    if not secret_key:
        secret_key = secrets.token_hex(32)
        logger.warning(
            "FLASK_SECRET_KEY is not set; using an ephemeral key for this process."
        )

    app.config.update(
        SECRET_KEY=secret_key,
        TEMPLATES_AUTO_RELOAD=True,
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.getenv("SESSION_COOKIE_SECURE", "false").lower()
        == "true",
        MAX_CONTENT_LENGTH=1 * 1024 * 1024,
    )

    repo = get_repository()

    # ------------------------------------------------------------------
    # Authentication & Authorization Helpers
    # ------------------------------------------------------------------
    def _configured_accounts() -> dict[str, dict[str, str]]:
        accounts: dict[str, dict[str, str]] = {}

        admin_user = os.getenv("ADMIN_USERNAME", "admin").strip()
        admin_hash = os.getenv("ADMIN_PASSWORD_HASH", "").strip()
        admin_pass = os.getenv("ADMIN_PASSWORD", "").strip()
        if admin_user and (admin_hash or admin_pass):
            accounts[admin_user.lower()] = {
                "username": admin_user,
                "role": "admin",
                "password_hash": admin_hash,
                "password": admin_pass,
            }

        staff_user = os.getenv("STAFF_USERNAME", "coordinator").strip()
        staff_hash = os.getenv("STAFF_PASSWORD_HASH", "").strip()
        staff_pass = os.getenv("STAFF_PASSWORD", "").strip()
        if staff_user and (staff_hash or staff_pass):
            accounts[staff_user.lower()] = {
                "username": staff_user,
                "role": "staff",
                "password_hash": staff_hash,
                "password": staff_pass,
            }

        return accounts

    def _verify_credentials(username: str, password: str) -> dict[str, str] | None:
        clean_user = username.strip()
        if not clean_user or not password:
            return None

        accounts = _configured_accounts()
        account = accounts.get(clean_user.lower())
        if account:
            if account["password_hash"]:
                if check_password_hash(account["password_hash"], password):
                    return {"username": account["username"], "role": account["role"]}
                return None

            if account["password"] and hmac.compare_digest(account["password"], password):
                return {"username": account["username"], "role": account["role"]}
            return None

        try:
            stored = repo.get_user_account(clean_user)
        except DatabaseError:
            return None

        if stored and stored.get("password_hash") and check_password_hash(
            stored["password_hash"], password
        ):
            return {
                "username": stored.get("username", clean_user),
                "role": stored.get("role", "user"),
            }
        return None

    def current_user() -> dict[str, str] | None:
        username = session.get("username")
        role = session.get("role")
        if username and role in {"admin", "staff", "user"}:
            return {"username": username, "role": role}
        return None

    def is_authenticated() -> bool:
        return current_user() is not None

    def is_staff_or_admin() -> bool:
        user = current_user()
        return bool(user and user["role"] in {"admin", "staff"})

    def is_admin() -> bool:
        user = current_user()
        return bool(user and user["role"] == "admin")

    def get_csrf_token() -> str:
        token = session.get("csrf_token")
        if not token:
            token = secrets.token_hex(32)
            session["csrf_token"] = token
        return token

    @app.before_request
    def _enforce_csrf() -> Any:
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            session_token = session.get("csrf_token", "")
            submitted_token = (
                request.headers.get("X-CSRF-Token")
                or request.form.get("csrf_token")
                or ""
            )
            if not session_token or not hmac.compare_digest(
                session_token, submitted_token
            ):
                if request.path.startswith("/api/"):
                    return (
                        jsonify(
                            {
                                "success": False,
                                "error": "Invalid or missing CSRF security token. Please refresh the page.",
                            }
                        ),
                        403,
                    )
                abort(403)
        return None

    def login_required(view: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(view)
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            if not is_authenticated():
                if request.path.startswith("/api/"):
                    return (
                        jsonify(
                            {
                                "success": False,
                                "error": "Authentication required. Please sign in as authorized staff or admin.",
                            }
                        ),
                        401,
                    )
                flash("Please sign in to access this feature.", "warning")
                return redirect(url_for("dashboard", next=request.path))
            return view(*args, **kwargs)

        return wrapped

    def staff_required(view: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(view)
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            if not is_authenticated():
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "Authentication required. Please sign in as authorized staff or admin.",
                        }
                    ),
                    401,
                )
            if not is_staff_or_admin():
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "Coordinator or Admin authorization is required for this action.",
                        }
                    ),
                    403,
                )
            return view(*args, **kwargs)

        return wrapped

    def admin_required(view: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(view)
        def wrapped(*args: Any, **kwargs: Any) -> Any:
            if not is_authenticated():
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "Authentication required.",
                        }
                    ),
                    401,
                )
            if not is_admin():
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": "Admin authorization is required to delete donor records.",
                        }
                    ),
                    403,
                )
            return view(*args, **kwargs)

        return wrapped

    @app.context_processor
    def inject_template_globals() -> dict[str, Any]:
        return {
            "csrf_token": get_csrf_token(),
            "current_user": current_user(),
            "is_authenticated": is_authenticated(),
            "is_staff_or_admin": is_staff_or_admin(),
            "is_admin": is_admin(),
            "blood_groups": VALID_BLOOD_GROUPS,
            "availability_statuses": VALID_AVAILABILITY_STATUSES,
            "auth_configured": len(_configured_accounts()) > 0,
        }

    # ------------------------------------------------------------------
    # Validation & Serialization Helpers
    # ------------------------------------------------------------------
    def validate_donor_payload(payload: dict[str, Any]) -> tuple[dict[str, str], dict[str, str]]:
        errors: dict[str, str] = {}

        full_name = str(payload.get("full_name", "")).strip()
        email = str(payload.get("email", "")).strip()
        mobile_raw = str(payload.get("mobile_number", "")).strip()
        blood_group = str(payload.get("blood_group", "")).strip().upper()
        city = str(payload.get("city", "")).strip()
        availability = str(payload.get("availability_status", "")).strip()

        if not full_name:
            errors["full_name"] = "Full name is required."
        elif not NAME_REGEX.match(full_name):
            errors["full_name"] = (
                "Enter a valid full name (2-100 letters, spaces, periods, or hyphens)."
            )

        if not email:
            errors["email"] = "Email address is required."
        elif len(email) > 120 or not EMAIL_REGEX.match(email):
            errors["email"] = "Enter a valid email address."

        digits_only = re.sub(r"\D", "", mobile_raw)
        if not mobile_raw:
            errors["mobile_number"] = "Mobile number is required."
        elif not PHONE_REGEX.match(mobile_raw) or not (10 <= len(digits_only) <= 15):
            errors["mobile_number"] = (
                "Enter a valid mobile number with 10 to 15 digits."
            )

        if blood_group not in VALID_BLOOD_GROUPS:
            errors["blood_group"] = "Select a valid blood group (A+ through O-)."

        if not city:
            errors["city"] = "City is required."
        elif not CITY_REGEX.match(city):
            errors["city"] = "Enter a valid city name (2-80 characters)."

        if availability not in VALID_AVAILABILITY_STATUSES:
            errors["availability_status"] = (
                "Availability status must be Available or Unavailable."
            )

        cleaned = {
            "full_name": " ".join(full_name.split()),
            "email": email,
            "mobile_number": mobile_raw,
            "blood_group": blood_group,
            "city": " ".join(city.split()).title(),
            "availability_status": availability,
        }
        return cleaned, errors

    def _mask_email(email: str) -> str:
        if "@" not in email:
            return "Restricted"
        local, domain = email.split("@", 1)
        prefix = local[:2] if len(local) >= 2 else local[:1]
        return f"{prefix}***@{domain}"

    def _mask_phone(phone: str) -> str:
        digits = re.sub(r"\D", "", phone)
        tail = digits[-4:] if len(digits) >= 4 else "****"
        return f"••••••{tail}"

    def serialize_donor(
        donor: dict[str, Any], include_contact: bool
    ) -> dict[str, Any]:
        record = {
            "donor_id": donor.get("donor_id", ""),
            "full_name": donor.get("full_name", ""),
            "blood_group": donor.get("blood_group", ""),
            "city": donor.get("city", ""),
            "availability_status": donor.get("availability_status", "Unavailable"),
            "created_at": donor.get("created_at", ""),
            "updated_at": donor.get("updated_at", ""),
            "contact_visible": include_contact,
        }
        if include_contact:
            record["email"] = donor.get("email", "")
            record["mobile_number"] = donor.get("mobile_number", "")
        else:
            record["email"] = _mask_email(donor.get("email", ""))
            record["mobile_number"] = _mask_phone(donor.get("mobile_number", ""))
        return record

    # ------------------------------------------------------------------
    # Page Routes
    # ------------------------------------------------------------------
    def _render_home(scroll_to: str | None = None) -> str:
        stats = None
        db_error = None
        try:
            stats = repo.get_statistics()
        except DatabaseError as exc:
            db_error = str(exc)
            logger.warning("Unable to load homepage stats: %s", exc)
        return render_template(
            "index.html",
            stats=stats,
            db_error=db_error,
            scroll_to=scroll_to,
        )

    @app.get("/")
    def home() -> str:
        if not is_authenticated():
            return render_template(
                "login.html",
                next_url=url_for("home_page"),
                auth_mode="login",
                reg_data={},
                reg_errors={},
            )
        return _render_home()

    @app.get("/home")
    def home_page() -> str:
        return _render_home()

    @app.get("/about")
    def about() -> str:
        return _render_home(scroll_to="about")

    @app.route("/register", methods=["GET", "POST"])
    def register() -> Any:
        if request.method == "GET":
            return render_template(
                "register.html",
                form_data={},
                errors={},
                created_donor=None,
            )

        cleaned, errors = validate_donor_payload(request.form)
        if errors:
            return (
                render_template(
                    "register.html",
                    form_data=request.form,
                    errors=errors,
                    created_donor=None,
                ),
                400,
            )

        try:
            created = repo.insert_donor(cleaned)
            flash(
                f"Thank you, {created['full_name']}! Your Donor ID is {created['donor_id']}.",
                "success",
            )
            return (
                render_template(
                    "register.html",
                    form_data={},
                    errors={},
                    created_donor=created,
                ),
                201,
            )
        except DuplicateDonorError as exc:
            errors["email"] = str(exc)
            return (
                render_template(
                    "register.html",
                    form_data=request.form,
                    errors=errors,
                    created_donor=None,
                ),
                409,
            )
        except DatabaseError as exc:
            flash(str(exc), "error")
            return (
                render_template(
                    "register.html",
                    form_data=request.form,
                    errors={},
                    created_donor=None,
                ),
                503,
            )

    @app.get("/find-blood")
    def find_blood() -> str:
        blood_group = request.args.get("blood_group", "").strip().upper()
        city = request.args.get("city", "").strip()
        only_available_param = request.args.get("only_available", "true").lower()
        only_available = only_available_param in {"1", "true", "on", "yes"}

        searched = "blood_group" in request.args or "city" in request.args
        errors: dict[str, str] = {}
        donors: list[dict[str, Any]] = []

        if searched:
            if not blood_group and not city:
                errors["search"] = "Select a blood group or enter a city to search."
            if blood_group and blood_group not in VALID_BLOOD_GROUPS:
                errors["blood_group"] = "Invalid blood group selected."
            if city and not CITY_REGEX.match(city):
                errors["city"] = "Enter a valid city name (2-80 letters)."

            if not errors:
                try:
                    matches = repo.search_donors(
                        blood_group=blood_group or None,
                        city=city or None,
                        only_available=only_available,
                    )
                    include_contact = is_authenticated()
                    donors = [
                        serialize_donor(item, include_contact=include_contact)
                        for item in matches
                    ]
                except DatabaseError as exc:
                    errors["database"] = str(exc)

        return render_template(
            "find_blood.html",
            donors=donors,
            searched=searched,
            errors=errors,
            filters={
                "blood_group": blood_group,
                "city": city,
                "only_available": only_available,
            },
        )

    @app.get("/dashboard")
    def dashboard() -> str:
        if not is_staff_or_admin():
            return render_template(
                "dashboard.html",
                stats=None,
                donors=[],
                health=None,
                db_error=None,
            )

        stats = None
        donors: list[dict[str, Any]] = []
        db_error = None
        health = repo.health_check()
        try:
            all_donors = repo.get_all_donors()
            donors = [serialize_donor(d, include_contact=True) for d in all_donors]
            stats = repo.get_statistics()
        except DatabaseError as exc:
            db_error = str(exc)

        return render_template(
            "dashboard.html",
            stats=stats,
            donors=donors,
            health=health,
            db_error=db_error,
        )

    # ------------------------------------------------------------------
    # Authentication Endpoints
    # ------------------------------------------------------------------
    @app.get("/login")
    def login_page() -> Any:
        next_url = request.args.get("next", "").strip()
        auth_mode = request.args.get("mode", "login").strip().lower()
        if auth_mode not in {"login", "register"}:
            auth_mode = "login"

        if is_authenticated() and request.args.get("switch") != "1":
            if next_url.startswith("/") and not next_url.startswith("//"):
                return redirect(next_url)
            return redirect(url_for("dashboard") if is_staff_or_admin() else url_for("home_page"))

        return render_template(
            "login.html",
            next_url=next_url,
            auth_mode=auth_mode,
            reg_data={},
            reg_errors={},
        )

    def _validate_user_registration(payload: dict[str, Any]) -> tuple[dict[str, str], dict[str, str]]:
        errors: dict[str, str] = {}
        full_name = str(payload.get("full_name", "")).strip()
        username = str(payload.get("username", "")).strip()
        email = str(payload.get("email", "")).strip()
        password = str(payload.get("password", ""))
        confirm_password = str(payload.get("confirm_password", ""))

        if not full_name or not NAME_REGEX.match(full_name):
            errors["full_name"] = "Enter your full name (2-100 letters)."
        if not username or not USERNAME_REGEX.match(username):
            errors["username"] = "Username must be 3-32 characters (letters, numbers, ., _, -)."
        elif username.lower() in _configured_accounts():
            errors["username"] = "This username is reserved. Please choose another."
        if not email or len(email) > 120 or not EMAIL_REGEX.match(email):
            errors["email"] = "Enter a valid email address."
        if len(password) < 6:
            errors["password"] = "Password must be at least 6 characters."
        if password != confirm_password:
            errors["confirm_password"] = "Passwords do not match."

        cleaned = {
            "full_name": " ".join(full_name.split()),
            "username": username,
            "email": email,
            "password": password,
        }
        return cleaned, errors

    @app.post("/register-user")
    def register_user_form() -> Any:
        next_url = request.form.get("next", "").strip()
        cleaned, errors = _validate_user_registration(request.form)
        if errors:
            return (
                render_template(
                    "login.html",
                    next_url=next_url,
                    auth_mode="register",
                    reg_data=request.form,
                    reg_errors=errors,
                ),
                400,
            )

        try:
            created = repo.create_user_account(
                username=cleaned["username"],
                email=cleaned["email"],
                password_hash=generate_password_hash(cleaned["password"]),
                full_name=cleaned["full_name"],
                role="user",
            )
        except DuplicateUserError as exc:
            errors["username"] = str(exc)
            return (
                render_template(
                    "login.html",
                    next_url=next_url,
                    auth_mode="register",
                    reg_data=request.form,
                    reg_errors=errors,
                ),
                409,
            )
        except DatabaseError as exc:
            flash(str(exc), "error")
            return (
                render_template(
                    "login.html",
                    next_url=next_url,
                    auth_mode="register",
                    reg_data=request.form,
                    reg_errors={},
                ),
                503,
            )

        session["username"] = created["username"]
        session["role"] = created["role"]
        session["csrf_token"] = secrets.token_hex(32)
        flash(
            f"Welcome, {created['full_name']}! Your account is active and donor contact details are now unlocked.",
            "success",
        )
        if next_url.startswith("/") and not next_url.startswith("//"):
            return redirect(next_url)
        return redirect(url_for("home_page"))

    @app.post("/login")
    def login_form() -> Any:
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        next_url = request.form.get("next", "").strip()
        source_page = request.form.get("source", "login").strip()

        def _error_redirect() -> Any:
            if source_page == "dashboard":
                return redirect(url_for("dashboard"))
            return redirect(url_for("login_page", next=next_url) if next_url else url_for("login_page"))

        user = _verify_credentials(username, password)
        if not user:
            flash("Invalid username or password.", "error")
            return _error_redirect()

        session["username"] = user["username"]
        session["role"] = user["role"]
        session["csrf_token"] = secrets.token_hex(32)
        flash(f"Signed in as {user['username']} ({user['role'].title()}).", "success")

        if next_url.startswith("/") and not next_url.startswith("//"):
            return redirect(next_url)
        if user["role"] in {"admin", "staff"}:
            return redirect(url_for("dashboard"))
        return redirect(url_for("home_page"))

    @app.post("/logout")
    def logout_form() -> Any:
        session.clear()
        flash("You have been signed out.", "info")
        return redirect(url_for("login_page"))

    @app.post("/api/auth/register")
    def api_register_user() -> Any:
        data = request.get_json(silent=True) or {}
        cleaned, errors = _validate_user_registration(data)
        if errors:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Please correct the highlighted registration errors.",
                        "errors": errors,
                    }
                ),
                400,
            )

        try:
            created = repo.create_user_account(
                username=cleaned["username"],
                email=cleaned["email"],
                password_hash=generate_password_hash(cleaned["password"]),
                full_name=cleaned["full_name"],
                role="user",
            )
        except DuplicateUserError as exc:
            return (
                jsonify({"success": False, "error": str(exc), "errors": {"username": str(exc)}}),
                409,
            )
        except DatabaseError as exc:
            return jsonify({"success": False, "error": str(exc)}), 503

        session["username"] = created["username"]
        session["role"] = created["role"]
        new_csrf = secrets.token_hex(32)
        session["csrf_token"] = new_csrf
        return (
            jsonify(
                {
                    "success": True,
                    "user": {"username": created["username"], "role": created["role"]},
                    "csrf_token": new_csrf,
                }
            ),
            201,
        )

    @app.post("/api/auth/login")
    def api_login() -> Any:
        data = request.get_json(silent=True) or {}
        username = str(data.get("username", "")).strip()
        password = str(data.get("password", ""))
        user = _verify_credentials(username, password)
        if not user:
            return (
                jsonify({"success": False, "error": "Invalid username or password."}),
                401,
            )

        session["username"] = user["username"]
        session["role"] = user["role"]
        new_csrf = secrets.token_hex(32)
        session["csrf_token"] = new_csrf
        return jsonify(
            {
                "success": True,
                "user": user,
                "csrf_token": new_csrf,
            }
        )

    @app.post("/api/auth/logout")
    def api_logout() -> Any:
        session.clear()
        return jsonify({"success": True})

    # ------------------------------------------------------------------
    # Donor REST API Endpoints
    # ------------------------------------------------------------------
    @app.post("/api/donors")
    def api_register_donor() -> Any:
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return (
                jsonify({"success": False, "error": "Invalid JSON request body."}),
                400,
            )

        cleaned, errors = validate_donor_payload(payload)
        if errors:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Please correct the highlighted validation errors.",
                        "errors": errors,
                    }
                ),
                400,
            )

        try:
            created = repo.insert_donor(cleaned)
            return (
                jsonify(
                    {
                        "success": True,
                        "message": "Donor registered successfully.",
                        "donor": serialize_donor(created, include_contact=True),
                    }
                ),
                201,
            )
        except DuplicateDonorError as exc:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": str(exc),
                        "errors": {"email": str(exc)},
                    }
                ),
                409,
            )
        except DatabaseError as exc:
            return jsonify({"success": False, "error": str(exc)}), 503

    @app.get("/api/donors/search")
    def api_search_donors() -> Any:
        blood_group = request.args.get("blood_group", "").strip().upper()
        city = request.args.get("city", "").strip()
        only_available = request.args.get("only_available", "true").lower() in {
            "1",
            "true",
            "yes",
            "on",
        }

        if not blood_group and not city:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Please select a blood group or enter a city.",
                    }
                ),
                400,
            )
        if blood_group and blood_group not in VALID_BLOOD_GROUPS:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Invalid blood group selected.",
                    }
                ),
                400,
            )
        if city and not CITY_REGEX.match(city):
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Enter a valid city name (2-80 letters).",
                    }
                ),
                400,
            )

        try:
            matches = repo.search_donors(
                blood_group=blood_group or None,
                city=city or None,
                only_available=only_available,
            )
            include_contact = is_authenticated()
            serialized = [
                serialize_donor(item, include_contact=include_contact)
                for item in matches
            ]
            return jsonify(
                {
                    "success": True,
                    "count": len(serialized),
                    "authorized": include_contact,
                    "donors": serialized,
                }
            )
        except DatabaseError as exc:
            return jsonify({"success": False, "error": str(exc)}), 503

    @app.get("/api/dashboard/stats")
    @staff_required
    def api_dashboard_stats() -> Any:
        try:
            stats = repo.get_statistics()
            all_donors = repo.get_all_donors()
            return jsonify(
                {
                    "success": True,
                    "stats": {
                        "total_donors": stats["total_donors"],
                        "available_donors": stats["available_donors"],
                        "unavailable_donors": stats["unavailable_donors"],
                        "total_cities": stats["total_cities"],
                        "blood_group_stats": stats["blood_group_stats"],
                        "recent_registrations": [
                            serialize_donor(d, include_contact=True)
                            for d in stats["recent_registrations"]
                        ],
                    },
                    "donors": [
                        serialize_donor(d, include_contact=True) for d in all_donors
                    ],
                }
            )
        except DatabaseError as exc:
            return jsonify({"success": False, "error": str(exc)}), 503

    @app.patch("/api/donors/<donor_id>/availability")
    @staff_required
    def api_update_availability(donor_id: str) -> Any:
        payload = request.get_json(silent=True) or {}
        new_status = str(payload.get("availability_status", "")).strip()
        if new_status not in VALID_AVAILABILITY_STATUSES:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "availability_status must be 'Available' or 'Unavailable'.",
                    }
                ),
                400,
            )

        try:
            updated = repo.update_availability(donor_id, new_status)
            return jsonify(
                {
                    "success": True,
                    "donor": serialize_donor(updated, include_contact=True),
                }
            )
        except DonorNotFoundError as exc:
            return jsonify({"success": False, "error": str(exc)}), 404
        except DatabaseError as exc:
            return jsonify({"success": False, "error": str(exc)}), 503

    @app.delete("/api/donors/<donor_id>")
    @admin_required
    def api_delete_donor(donor_id: str) -> Any:
        try:
            repo.delete_donor(donor_id)
            return jsonify(
                {
                    "success": True,
                    "message": f"Donor {donor_id} deleted successfully.",
                    "donor_id": donor_id,
                }
            )
        except DonorNotFoundError as exc:
            return jsonify({"success": False, "error": str(exc)}), 404
        except DatabaseError as exc:
            return jsonify({"success": False, "error": str(exc)}), 503

    @app.get("/health")
    def health_check() -> Any:
        db_health = repo.health_check()
        status_code = 200 if db_health.get("connected") else 503
        return (
            jsonify(
                {
                    "service": "BloodBridge",
                    "status": "healthy" if status_code == 200 else "degraded",
                    "database": db_health,
                }
            ),
            status_code,
        )

    # ------------------------------------------------------------------
    # Error Handlers
    # ------------------------------------------------------------------
    @app.errorhandler(403)
    def handle_forbidden(error: Any) -> Any:
        if request.path.startswith("/api/"):
            return jsonify({"success": False, "error": "Forbidden."}), 403
        flash("Security validation failed or permission denied.", "error")
        return redirect(url_for("home"))

    @app.errorhandler(404)
    def handle_not_found(error: Any) -> Any:
        if request.path.startswith("/api/"):
            return jsonify({"success": False, "error": "Resource not found."}), 404
        return render_template("index.html", stats=None, db_error=None, scroll_to=None), 404

    @app.errorhandler(500)
    def handle_internal_error(error: Any) -> Any:
        logger.exception("Unhandled server error: %s", error)
        if request.path.startswith("/api/"):
            return jsonify({"success": False, "error": "Internal server error."}), 500
        flash("An unexpected error occurred. Please try again.", "error")
        return redirect(url_for("home"))

    return app


app = create_app()


def main() -> None:
    parser = argparse.ArgumentParser(description="BloodBridge Flask Application")
    parser.add_argument(
        "--init-db",
        action="store_true",
        help="Ensure the BloodDonors DynamoDB table exists before starting.",
    )
    args = parser.parse_args()

    if args.init_db:
        repo = get_repository()
        table_info = repo.ensure_table_exists()
        logger.info("DynamoDB table ready: %s", table_info.get("TableName", "BloodDonors"))
        return

    port = int(os.getenv("PORT", "5000"))
    debug = os.getenv("FLASK_DEBUG", "false").lower() == "true"
    host = os.getenv("HOST", "0.0.0.0")
    app.run(host=host, port=port, debug=debug)


if __name__ == "__main__":
    main()
