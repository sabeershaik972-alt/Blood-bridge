"""Database access layer for BloodBridge using AWS DynamoDB via Boto3.

Credentials are never hardcoded here. On Amazon EC2, Boto3 automatically
resolves temporary credentials from the attached EC2 IAM Instance Profile.
For local development, standard AWS CLI profiles, environment variables,
DynamoDB Local (via DYNAMODB_ENDPOINT_URL), or explicit local JSON mode
(STORAGE_BACKEND=local) can be used.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import boto3
from boto3.dynamodb.conditions import And, Attr
from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError

logger = logging.getLogger(__name__)

VALID_BLOOD_GROUPS = ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")
VALID_AVAILABILITY_STATUSES = ("Available", "Unavailable")


class DatabaseError(Exception):
    """Base exception for BloodBridge database operations."""


class DuplicateDonorError(DatabaseError):
    """Raised when a donor with the same email already exists."""


class DonorNotFoundError(DatabaseError):
    """Raised when a requested donor_id does not exist."""


class DuplicateUserError(DatabaseError):
    """Raised when a username is already registered."""


def _is_donor_item(item: dict[str, Any]) -> bool:
    donor_id = str(item.get("donor_id", ""))
    return not donor_id.startswith("USER#") and item.get("record_type") != "user_account"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _build_donor_item(donor_data: dict[str, Any]) -> dict[str, str]:
    now = _utc_now_iso()
    email = donor_data["email"].strip()
    city = donor_data["city"].strip()
    return {
        "donor_id": f"BB-{uuid.uuid4().hex[:8].upper()}",
        "full_name": donor_data["full_name"].strip(),
        "email": email,
        "email_lower": email.lower(),
        "mobile_number": donor_data["mobile_number"].strip(),
        "blood_group": donor_data["blood_group"].strip().upper(),
        "city": city,
        "city_lower": city.lower(),
        "availability_status": donor_data["availability_status"].strip(),
        "created_at": now,
        "updated_at": now,
    }


def _compute_statistics(donors: list[dict[str, Any]]) -> dict[str, Any]:
    sorted_donors = sorted(
        donors,
        key=lambda item: item.get("created_at", ""),
        reverse=True,
    )

    blood_group_stats = {
        bg: {"total": 0, "available": 0, "unavailable": 0}
        for bg in VALID_BLOOD_GROUPS
    }
    cities: set[str] = set()
    available_count = 0

    for donor in sorted_donors:
        bg = donor.get("blood_group", "")
        status = donor.get("availability_status", "Unavailable")
        city = (donor.get("city") or "").strip().lower()
        if city:
            cities.add(city)

        is_available = status == "Available"
        if is_available:
            available_count += 1

        if bg in blood_group_stats:
            blood_group_stats[bg]["total"] += 1
            if is_available:
                blood_group_stats[bg]["available"] += 1
            else:
                blood_group_stats[bg]["unavailable"] += 1

    total = len(sorted_donors)
    return {
        "total_donors": total,
        "available_donors": available_count,
        "unavailable_donors": total - available_count,
        "total_cities": len(cities),
        "blood_group_stats": blood_group_stats,
        "recent_registrations": sorted_donors[:8],
    }


class DynamoDBDonorRepository:
    """Boto3 repository for the BloodDonors DynamoDB table."""

    def __init__(
        self,
        table_name: str | None = None,
        region_name: str | None = None,
        endpoint_url: str | None = None,
    ) -> None:
        self.table_name = table_name or os.getenv("DYNAMODB_TABLE_NAME", "BloodDonors")
        self.region_name = region_name or os.getenv("AWS_REGION", "us-east-1")
        self.endpoint_url = endpoint_url or os.getenv("DYNAMODB_ENDPOINT_URL") or None

        resource_kwargs: dict[str, Any] = {"region_name": self.region_name}
        if self.endpoint_url:
            resource_kwargs["endpoint_url"] = self.endpoint_url

        # Boto3 uses the standard AWS credential provider chain (EC2 IAM Role first on EC2).
        self.dynamodb = boto3.resource("dynamodb", **resource_kwargs)
        self.client = boto3.client("dynamodb", **resource_kwargs)
        self.table = self.dynamodb.Table(self.table_name)

    def ensure_table_exists(self) -> dict[str, Any]:
        """Create the BloodDonors table if it does not already exist."""
        try:
            desc = self.client.describe_table(TableName=self.table_name)
            return desc["Table"]
        except ClientError as exc:
            error_code = exc.response.get("Error", {}).get("Code", "")
            if error_code != "ResourceNotFoundException":
                raise DatabaseError(f"Unable to inspect DynamoDB table: {exc}") from exc

        try:
            response = self.client.create_table(
                TableName=self.table_name,
                KeySchema=[{"AttributeName": "donor_id", "KeyType": "HASH"}],
                AttributeDefinitions=[
                    {"AttributeName": "donor_id", "AttributeType": "S"}
                ],
                BillingMode="PAY_PER_REQUEST",
                Tags=[
                    {"Key": "Application", "Value": "BloodBridge"},
                    {"Key": "ManagedBy", "Value": "BloodBridgeSetup"},
                ],
            )
            waiter = self.client.get_waiter("table_exists")
            waiter.wait(TableName=self.table_name)
            return response["TableDescription"]
        except (ClientError, BotoCoreError, NoCredentialsError) as exc:
            raise DatabaseError(f"Failed to create DynamoDB table: {exc}") from exc

    def _scan_with_filter(self, filter_expression: Any = None) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        scan_kwargs: dict[str, Any] = {}
        if filter_expression is not None:
            scan_kwargs["FilterExpression"] = filter_expression

        try:
            response = self.table.scan(**scan_kwargs)
            items.extend(response.get("Items", []))

            while "LastEvaluatedKey" in response:
                scan_kwargs["ExclusiveStartKey"] = response["LastEvaluatedKey"]
                response = self.table.scan(**scan_kwargs)
                items.extend(response.get("Items", []))
        except NoCredentialsError as exc:
            raise DatabaseError(
                "AWS credentials were not found. Attach an IAM role on EC2 or configure AWS CLI credentials."
            ) from exc
        except (ClientError, BotoCoreError) as exc:
            raise DatabaseError(f"DynamoDB scan failed: {exc}") from exc

        return items

    def _email_exists(self, email: str) -> bool:
        matches = self._scan_with_filter(Attr("email_lower").eq(email.strip().lower()))
        return any(_is_donor_item(item) for item in matches)

    def insert_donor(self, donor_data: dict[str, Any]) -> dict[str, Any]:
        """Insert a new donor record into the BloodDonors table."""
        if self._email_exists(donor_data["email"]):
            raise DuplicateDonorError(
                "A donor with this email address is already registered."
            )

        item = _build_donor_item(donor_data)
        try:
            self.table.put_item(
                Item=item,
                ConditionExpression="attribute_not_exists(donor_id)",
            )
            return item
        except NoCredentialsError as exc:
            raise DatabaseError(
                "AWS credentials were not found. Attach an IAM role on EC2 or configure AWS CLI credentials."
            ) from exc
        except (ClientError, BotoCoreError) as exc:
            raise DatabaseError(f"Failed to register donor in DynamoDB: {exc}") from exc

    def get_donor(self, donor_id: str) -> dict[str, Any]:
        """Retrieve a single donor record by donor_id."""
        try:
            response = self.table.get_item(Key={"donor_id": donor_id})
        except NoCredentialsError as exc:
            raise DatabaseError(
                "AWS credentials were not found. Attach an IAM role on EC2 or configure AWS CLI credentials."
            ) from exc
        except (ClientError, BotoCoreError) as exc:
            raise DatabaseError(f"Failed to retrieve donor: {exc}") from exc

        item = response.get("Item")
        if not item or not _is_donor_item(item):
            raise DonorNotFoundError(f"Donor '{donor_id}' was not found.")
        return item

    def get_all_donors(self) -> list[dict[str, Any]]:
        """Retrieve all donor records sorted newest first."""
        items = [item for item in self._scan_with_filter() if _is_donor_item(item)]
        return sorted(items, key=lambda d: d.get("created_at", ""), reverse=True)

    def search_donors(
        self,
        blood_group: str | None = None,
        city: str | None = None,
        only_available: bool = True,
    ) -> list[dict[str, Any]]:
        """Search donors by blood group, city, and availability status."""
        conditions = []
        if blood_group:
            conditions.append(Attr("blood_group").eq(blood_group.strip().upper()))
        if city:
            conditions.append(Attr("city_lower").contains(city.strip().lower()))
        if only_available:
            conditions.append(Attr("availability_status").eq("Available"))

        filter_expr = None
        if len(conditions) == 1:
            filter_expr = conditions[0]
        elif len(conditions) > 1:
            filter_expr = And(*conditions)

        items = [
            item for item in self._scan_with_filter(filter_expr) if _is_donor_item(item)
        ]
        return sorted(items, key=lambda d: d.get("created_at", ""), reverse=True)

    def update_availability(
        self, donor_id: str, availability_status: str
    ) -> dict[str, Any]:
        """Update a donor's availability_status in DynamoDB."""
        if availability_status not in VALID_AVAILABILITY_STATUSES:
            raise ValueError("Invalid availability status.")

        try:
            response = self.table.update_item(
                Key={"donor_id": donor_id},
                UpdateExpression="SET availability_status = :status, updated_at = :updated",
                ConditionExpression="attribute_exists(donor_id)",
                ExpressionAttributeValues={
                    ":status": availability_status,
                    ":updated": _utc_now_iso(),
                },
                ReturnValues="ALL_NEW",
            )
            return response["Attributes"]
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise DonorNotFoundError(f"Donor '{donor_id}' was not found.") from exc
            raise DatabaseError(f"Failed to update donor availability: {exc}") from exc
        except (BotoCoreError, NoCredentialsError) as exc:
            raise DatabaseError(f"Failed to update donor availability: {exc}") from exc

    def delete_donor(self, donor_id: str) -> None:
        """Delete a donor record from DynamoDB by donor_id."""
        try:
            self.table.delete_item(
                Key={"donor_id": donor_id},
                ConditionExpression="attribute_exists(donor_id)",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise DonorNotFoundError(f"Donor '{donor_id}' was not found.") from exc
            raise DatabaseError(f"Failed to delete donor: {exc}") from exc
        except (BotoCoreError, NoCredentialsError) as exc:
            raise DatabaseError(f"Failed to delete donor: {exc}") from exc

    def get_statistics(self) -> dict[str, Any]:
        """Return aggregate donor metrics and recent registrations."""
        donors = self.get_all_donors()
        return _compute_statistics(donors)

    def create_user_account(
        self,
        username: str,
        email: str,
        password_hash: str,
        full_name: str,
        role: str = "user",
    ) -> dict[str, Any]:
        """Persist a new portal user account in the BloodDonors table."""
        username_clean = username.strip()
        username_lower = username_clean.lower()
        now = _utc_now_iso()
        item = {
            "donor_id": f"USER#{username_lower}",
            "record_type": "user_account",
            "username": username_clean,
            "username_lower": username_lower,
            "full_name": full_name.strip(),
            "email": email.strip(),
            "email_lower": email.strip().lower(),
            "password_hash": password_hash,
            "role": role,
            "created_at": now,
            "updated_at": now,
        }
        try:
            self.table.put_item(
                Item=item,
                ConditionExpression="attribute_not_exists(donor_id)",
            )
            return item
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise DuplicateUserError(
                    "This username is already taken. Please choose another."
                ) from exc
            raise DatabaseError(f"Failed to register user account: {exc}") from exc
        except (BotoCoreError, NoCredentialsError) as exc:
            raise DatabaseError(f"Failed to register user account: {exc}") from exc

    def get_user_account(self, username: str) -> dict[str, Any] | None:
        """Retrieve a portal user account by username."""
        key = f"USER#{username.strip().lower()}"
        try:
            response = self.table.get_item(Key={"donor_id": key})
            item = response.get("Item")
            if item and item.get("record_type") == "user_account":
                return item
            return None
        except (ClientError, BotoCoreError, NoCredentialsError) as exc:
            raise DatabaseError(f"Failed to look up user account: {exc}") from exc

    def health_check(self) -> dict[str, Any]:
        """Check DynamoDB table connectivity for status diagnostics."""
        try:
            desc = self.client.describe_table(TableName=self.table_name)["Table"]
            return {
                "connected": True,
                "backend": "AWS DynamoDB" if not self.endpoint_url else "DynamoDB Local",
                "table_name": self.table_name,
                "region": self.region_name,
                "table_status": desc.get("TableStatus", "UNKNOWN"),
            }
        except Exception as exc:
            logger.warning("DynamoDB health check failed: %s", exc)
            return {
                "connected": False,
                "backend": "AWS DynamoDB" if not self.endpoint_url else "DynamoDB Local",
                "table_name": self.table_name,
                "region": self.region_name,
                "error": str(exc),
            }


class LocalJsonDonorRepository:
    """Thread-safe local JSON repository used only when STORAGE_BACKEND=local."""

    def __init__(self, file_path: str | None = None) -> None:
        default_path = Path(__file__).resolve().parent / "local_donors.json"
        self.file_path = Path(file_path) if file_path else default_path
        self.users_file_path = self.file_path.parent / "local_users.json"
        self._lock = threading.Lock()
        if not self.file_path.exists():
            self._write_items([])
        if not self.users_file_path.exists():
            self._write_users([])

    def _read_users(self) -> list[dict[str, Any]]:
        if not self.users_file_path.exists():
            return []
        with self.users_file_path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
            return data if isinstance(data, list) else []

    def _write_users(self, users: list[dict[str, Any]]) -> None:
        with self.users_file_path.open("w", encoding="utf-8") as fh:
            json.dump(users, fh, indent=2)

    def _read_items(self) -> list[dict[str, Any]]:
        if not self.file_path.exists():
            return []
        with self.file_path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
            return data if isinstance(data, list) else []

    def _write_items(self, items: list[dict[str, Any]]) -> None:
        with self.file_path.open("w", encoding="utf-8") as fh:
            json.dump(items, fh, indent=2)

    def ensure_table_exists(self) -> dict[str, Any]:
        return {"TableName": "BloodDonors (Local JSON)", "TableStatus": "ACTIVE"}

    def insert_donor(self, donor_data: dict[str, Any]) -> dict[str, Any]:
        email_lower = donor_data["email"].strip().lower()
        with self._lock:
            items = self._read_items()
            if any(d.get("email_lower") == email_lower for d in items):
                raise DuplicateDonorError(
                    "A donor with this email address is already registered."
                )
            item = _build_donor_item(donor_data)
            items.append(item)
            self._write_items(items)
            return item

    def get_donor(self, donor_id: str) -> dict[str, Any]:
        with self._lock:
            for item in self._read_items():
                if item.get("donor_id") == donor_id:
                    return item
        raise DonorNotFoundError(f"Donor '{donor_id}' was not found.")

    def get_all_donors(self) -> list[dict[str, Any]]:
        with self._lock:
            items = self._read_items()
        return sorted(items, key=lambda d: d.get("created_at", ""), reverse=True)

    def search_donors(
        self,
        blood_group: str | None = None,
        city: str | None = None,
        only_available: bool = True,
    ) -> list[dict[str, Any]]:
        bg_target = blood_group.strip().upper() if blood_group else None
        city_target = city.strip().lower() if city else None

        results = []
        for donor in self.get_all_donors():
            if bg_target and donor.get("blood_group") != bg_target:
                continue
            if city_target and city_target not in donor.get("city_lower", ""):
                continue
            if only_available and donor.get("availability_status") != "Available":
                continue
            results.append(donor)
        return results

    def update_availability(
        self, donor_id: str, availability_status: str
    ) -> dict[str, Any]:
        if availability_status not in VALID_AVAILABILITY_STATUSES:
            raise ValueError("Invalid availability status.")
        with self._lock:
            items = self._read_items()
            for item in items:
                if item.get("donor_id") == donor_id:
                    item["availability_status"] = availability_status
                    item["updated_at"] = _utc_now_iso()
                    self._write_items(items)
                    return item
        raise DonorNotFoundError(f"Donor '{donor_id}' was not found.")

    def delete_donor(self, donor_id: str) -> None:
        with self._lock:
            items = self._read_items()
            remaining = [item for item in items if item.get("donor_id") != donor_id]
            if len(remaining) == len(items):
                raise DonorNotFoundError(f"Donor '{donor_id}' was not found.")
            self._write_items(remaining)

    def get_statistics(self) -> dict[str, Any]:
        return _compute_statistics(self.get_all_donors())

    def create_user_account(
        self,
        username: str,
        email: str,
        password_hash: str,
        full_name: str,
        role: str = "user",
    ) -> dict[str, Any]:
        username_clean = username.strip()
        username_lower = username_clean.lower()
        email_lower = email.strip().lower()
        now = _utc_now_iso()
        with self._lock:
            users = self._read_users()
            if any(u.get("username_lower") == username_lower for u in users):
                raise DuplicateUserError(
                    "This username is already taken. Please choose another."
                )
            if any(u.get("email_lower") == email_lower for u in users):
                raise DuplicateUserError(
                    "An account with this email address already exists."
                )
            user_item = {
                "donor_id": f"USER#{username_lower}",
                "record_type": "user_account",
                "username": username_clean,
                "username_lower": username_lower,
                "full_name": full_name.strip(),
                "email": email.strip(),
                "email_lower": email_lower,
                "password_hash": password_hash,
                "role": role,
                "created_at": now,
                "updated_at": now,
            }
            users.append(user_item)
            self._write_users(users)
            return user_item

    def get_user_account(self, username: str) -> dict[str, Any] | None:
        username_lower = username.strip().lower()
        with self._lock:
            for user in self._read_users():
                if user.get("username_lower") == username_lower:
                    return user
        return None

    def health_check(self) -> dict[str, Any]:
        return {
            "connected": True,
            "backend": "Local JSON Store (Dev Only)",
            "table_name": str(self.file_path.name),
            "region": "local",
            "table_status": "ACTIVE",
        }


def get_repository() -> DynamoDBDonorRepository | LocalJsonDonorRepository:
    """Return the configured donor repository (DynamoDB by default)."""
    backend = os.getenv("STORAGE_BACKEND", "dynamodb").strip().lower()
    if backend == "local":
        logger.warning(
            "Using LocalJsonDonorRepository (STORAGE_BACKEND=local). Switch to 'dynamodb' for AWS."
        )
        return LocalJsonDonorRepository()
    return DynamoDBDonorRepository()
