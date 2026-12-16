# BLOODBRIDGE – Optimizing Blood Resources Using AWS EC2, DynamoDB, and IAM Integration

**BloodBridge** is a full-stack cloud-native healthcare web application designed to streamline blood donor registration, real-time blood availability search, and centralized administrative inventory management.

It pairs a responsive **HTML / CSS / JavaScript** frontend with a **Python Flask** backend, persisting donor records in **Amazon DynamoDB** via **Python Boto3**, hosted on **Amazon EC2 (Linux)**, and secured with an **AWS IAM Role** (zero hardcoded AWS credentials).

---

## Key Features

- **Home & Architecture Overview (`/`, `/about`)**: Healthcare-themed landing page with live network statistics, quick blood-group links, **Search Blood** and **Become a Donor** CTAs, and blood compatibility reference.
- **Donor Registration (`/register`)**: Validated registration form (Full Name, Email, Mobile Number, Blood Group `A+`–`O-`, City, Availability Status) with duplicate email prevention and instant `donor_id` generation in DynamoDB.
- **Find Blood (`/find-blood`)**: Search donors by Blood Group and City with an "Available donors only" filter. Donor mobile numbers and emails are **masked publicly** and revealed only to authenticated Staff/Admin users.
- **Role-Protected Admin Dashboard (`/dashboard`)**:
  - Total registered donors, available donors, unavailable donors, and cities covered
  - Per-blood-group availability breakdown across all 8 groups
  - Recent registrations list
  - Live donor filtering, availability toggling (`Staff` & `Admin`), and permanent donor deletion (`Admin` authorization required)
- **Security**: CSRF protection, HTTPOnly session cookies, timing-safe credential checks (supports Werkzeug password hashes), input validation, and environment-variable configuration.

---

## Project Structure

```text
blood bridge/
├── app.py                  # Flask application, routes, validation, auth & APIs
├── database.py             # Boto3 DynamoDB repository (BloodDonors table)
├── requirements.txt        # Python dependencies
├── .env.example            # Environment variable template
├── README.md               # Setup, Windows local run, and AWS deployment guide
├── static/
│   ├── style.css           # Healthcare design system (Navy, Teal, White, Light Grey)
│   └── script.js           # Client validation, AJAX calls, modals & live dashboard
└── templates/
    ├── base.html           # Shared navbar, login modal, flash messages & footer
    ├── index.html          # Home & About section
    ├── register.html       # Donor registration form
    ├── find_blood.html     # Blood search & protected contact view
    └── dashboard.html      # Admin & Staff analytics + donor management
```

---

## Environment Variables

Copy `.env.example` to `.env` and configure your values:

| Variable | Description | Default |
|---|---|---|
| `FLASK_SECRET_KEY` | Long random secret for signing Flask sessions | Ephemeral in dev |
| `FLASK_DEBUG` | Set `false` in production | `false` |
| `PORT` | HTTP port for Flask dev server | `5000` |
| `AWS_REGION` | AWS region hosting your DynamoDB table | `us-east-1` |
| `DYNAMODB_TABLE_NAME` | DynamoDB table name | `BloodDonors` |
| `DYNAMODB_ENDPOINT_URL` | Optional endpoint for DynamoDB Local (e.g. `http://localhost:8000`) | Unset |
| `STORAGE_BACKEND` | `dynamodb` (default) or `local` (offline JSON dev store) | `dynamodb` |
| `ADMIN_USERNAME` | Admin login username (can update & delete donors) | `admin` |
| `ADMIN_PASSWORD` / `ADMIN_PASSWORD_HASH` | Admin password or Werkzeug hash | Required for login |
| `STAFF_USERNAME` | Coordinator login username (can view contacts & toggle status) | `coordinator` |
| `STAFF_PASSWORD` / `STAFF_PASSWORD_HASH` | Coordinator password or Werkzeug hash | Required for login |

> **Generating a password hash (recommended for production):**
> ```bash
> python -c "from werkzeug.security import generate_password_hash; print(generate_password_hash('YourStrongPassword'))"
> ```
> Store the resulting string in `ADMIN_PASSWORD_HASH` / `STAFF_PASSWORD_HASH` and omit the plaintext password variables.

---

## Running Locally on Windows

### Prerequisites
- Python 3.10+ installed ([python.org](https://www.python.org/downloads/))
- (Optional) AWS CLI v2 configured, or DynamoDB Local, or `STORAGE_BACKEND=local` for offline UI testing

### Step-by-Step (PowerShell)

1. **Open PowerShell in the project folder:**
   ```powershell
   cd "c:\Users\HP\Desktop\blood bridge"
   ```

2. **Create and activate a virtual environment:**
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

3. **Install dependencies:**
   ```powershell
   pip install -r requirements.txt
   ```

4. **Create `.env` from `.env.example`:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env` to set `FLASK_SECRET_KEY`, `ADMIN_PASSWORD`, and `STAFF_PASSWORD`.

5. **Choose how to connect the database locally:**
   - **Option A — Real AWS DynamoDB (via AWS CLI profile):**
     Ensure `aws configure` is set up on your machine (do **not** put AWS keys in source code), keep `STORAGE_BACKEND=dynamodb`, and initialize the table:
     ```powershell
     python app.py --init-db
     ```
   - **Option B — DynamoDB Local (Docker / JAR):**
     Set `DYNAMODB_ENDPOINT_URL=http://localhost:8000` in `.env`, then run:
     ```powershell
     python app.py --init-db
     ```
   - **Option C — Offline Local UI Testing (No AWS needed):**
     Set `STORAGE_BACKEND=local` in `.env` to use the local JSON store (`local_donors.json`) while testing the forms, search privacy masking, and admin dashboard.

6. **Start the application:**
   ```powershell
   python app.py
   ```
   Open your browser at `http://127.0.0.1:5000`.

---

## Step-by-Step AWS Configuration

### 1. AWS DynamoDB Setup (`BloodDonors`)

1. Sign in to the **AWS Management Console** and open **Amazon DynamoDB** in your target region (e.g. `us-east-1`).
2. Click **Create table**.
3. Set:
   - **Table name:** `BloodDonors`
   - **Partition key:** `donor_id` (Type: **String**)
   - **Sort key:** *(Leave empty)*
4. Under **Table settings**, select **Customize settings** or **Default settings** (**On-demand** capacity mode is ideal for unpredictable healthcare traffic).
5. Click **Create table** and wait until the status becomes **Active**.

*(Alternative via AWS CLI)*:
```bash
aws dynamodb create-table \
  --table-name BloodDonors \
  --attribute-definitions AttributeName=donor_id,AttributeType=S \
  --key-schema AttributeName=donor_id,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST \
  --region us-east-1
```

---

### 2. AWS IAM Role Setup (Least-Privilege Security)

Never embed `AWS_ACCESS_KEY_ID` or `AWS_SECRET_ACCESS_KEY` in code or `.env` on EC2. Instead, attach an IAM Role directly to your EC2 instance.

1. Open **AWS IAM** &rarr; **Policies** &rarr; **Create policy** &rarr; **JSON**.
2. Paste the following least-privilege policy (replace `<REGION>` and `<ACCOUNT_ID>`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "BloodBridgeDynamoDBAccess",
      "Effect": "Allow",
      "Action": [
        "dynamodb:PutItem",
        "dynamodb:GetItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Scan",
        "dynamodb:Query",
        "dynamodb:DescribeTable"
      ],
      "Resource": "arn:aws:dynamodb:<REGION>:<ACCOUNT_ID>:table/BloodDonors"
    }
  ]
}
```

3. Name the policy `BloodBridgeDynamoDBPolicy` and click **Create policy**.
4. Go to **IAM** &rarr; **Roles** &rarr; **Create role**:
   - **Trusted entity type:** AWS service
   - **Use case:** EC2
5. Attach `BloodBridgeDynamoDBPolicy`.
6. Name the role `BloodBridgeEC2Role` and click **Create role**.

---

### 3. AWS EC2 Linux Deployment

1. **Launch an EC2 Instance**:
   - AMI: **Amazon Linux 2023** (or Ubuntu 22.04/24.04 LTS)
   - Instance Type: `t3.micro` / `t2.micro` (or larger for production)
   - Security Group inbound rules:
     - `SSH (22)` from your trusted IP only
     - `HTTP (80)` and/or `HTTPS (443)` from `0.0.0.0/0`
   - Under **Advanced details** &rarr; **IAM instance profile**, select **`BloodBridgeEC2Role`**.
     *(If the instance is already running: EC2 Console &rarr; Actions &rarr; Security &rarr; Modify IAM role &rarr; attach `BloodBridgeEC2Role`.)*

2. **SSH into the EC2 instance and install dependencies** (Amazon Linux 2023 example):
   ```bash
   sudo dnf update -y
   sudo dnf install -y python3 python3-pip git nginx
   ```

3. **Deploy the application files** (e.g. to `/opt/bloodbridge`):
   ```bash
   sudo mkdir -p /opt/bloodbridge
   sudo chown -R ec2-user:ec2-user /opt/bloodbridge
   cd /opt/bloodbridge
   # Copy or git clone your project files here
   python3 -m venv .venv
   source .venv/bin/activate
   pip install --upgrade pip
   pip install -r requirements.txt
   ```

4. **Configure `.env` on EC2** (note: **no** AWS keys needed!):
   ```bash
   cp .env.example .env
   nano .env
   ```
   Set:
   ```ini
   FLASK_SECRET_KEY=<generate-a-64-char-random-hex-string>
   FLASK_DEBUG=false
   AWS_REGION=us-east-1
   DYNAMODB_TABLE_NAME=BloodDonors
   STORAGE_BACKEND=dynamodb
   ADMIN_USERNAME=admin
   ADMIN_PASSWORD_HASH=<werkzeug-pbkdf2-hash>
   STAFF_USERNAME=coordinator
   STAFF_PASSWORD_HASH=<werkzeug-pbkdf2-hash>
   ```
   Verify IAM + DynamoDB connectivity:
   ```bash
   python -c "from database import get_repository; print(get_repository().health_check())"
   ```

5. **Create a `systemd` service for Gunicorn** (`/etc/systemd/system/bloodbridge.service`):
   ```ini
   [Unit]
   Description=BloodBridge Flask Application (Gunicorn)
   After=network.target

   [Service]
   User=ec2-user
   Group=ec2-user
   WorkingDirectory=/opt/bloodbridge
   EnvironmentFile=/opt/bloodbridge/.env
   ExecStart=/opt/bloodbridge/.venv/bin/gunicorn --workers 3 --bind 127.0.0.1:5000 app:app
   Restart=always
   RestartSec=5

   [Install]
   WantedBy=multi-user.target
   ```

   Enable and start the service:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now bloodbridge
   sudo systemctl status bloodbridge
   ```

6. **Configure Nginx reverse proxy** (`/etc/nginx/conf.d/bloodbridge.conf`):
   ```nginx
   server {
       listen 80;
       server_name _;

       location / {
           proxy_pass http://127.0.0.1:5000;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
       }
   }
   ```
   ```bash
   sudo nginx -t
   sudo systemctl enable --now nginx
   ```
   *(For HTTPS in production, configure a domain and install an SSL certificate with Certbot or terminate TLS on an AWS Application Load Balancer, and set `SESSION_COOKIE_SECURE=true` in `.env`.)*

---

## REST API Endpoints

| Method & Path | Access | Purpose |
|---|---|---|
| `POST /api/donors` | Public | Register a new donor in `BloodDonors` |
| `GET /api/donors/search` | Public / Auth | Search donors; contact fields masked unless signed in |
| `POST /api/auth/login` | Public | Authenticate as `staff` or `admin` |
| `POST /api/auth/logout` | Authenticated | Clear session |
| `GET /api/dashboard/stats` | `staff` or `admin` | Fetch KPIs, blood group stats, and donor list |
| `PATCH /api/donors/<donor_id>/availability` | `staff` or `admin` | Update `Available` / `Unavailable` status |
| `DELETE /api/donors/<donor_id>` | `admin` only | Permanently delete a donor record from DynamoDB |
| `GET /health` | Public | Health check for EC2 / Load Balancer |
