# play-uploader

Zero-cost GitHub Actions automation for uploading Android App Bundles (`.aab`) and Google Play Store listing assets using the official Google Play Developer API (`googleapis` v3).

## 1. Create a Google Cloud Service Account & Grant Play Console Access

1. In [Google Cloud Console](https://console.cloud.google.com/), create or select a project and enable the **Google Play Android Developer API**.
2. Go to **IAM & Admin → Service Accounts** and create a new service account.
3. Open the service account, go to **Keys → Add Key → Create new key → JSON**, and download the JSON key file.
4. In [Google Play Console](https://play.google.com/console/), go to **Users and permissions → Invite new users**.
5. Enter the service account email address and grant it these permissions (at the app or account level):
   - **Release manager** (or release tracks permission)
   - **Manage store presence**
6. Click **Invite user** to apply the permissions.

## 2. Add `SERVICE_ACCOUNT_JSON` to GitHub Secrets

1. Push this project to a **private** GitHub repository.
2. Open your repository **Settings → Secrets and variables → Actions**.
3. Click **New repository secret**.
4. Set:
   - **Name:** `SERVICE_ACCOUNT_JSON`
   - **Secret:** The full contents of the downloaded service account JSON file.

## 3. Add Release Assets to `release/`

Place only the files you want to update into the `release/` directory (all are optional):

| Path | Description | Limits / Format |
| --- | --- | --- |
| `release/app-release.aab` | Signed Android App Bundle | Uploaded & released as `completed` on the chosen track |
| `release/title.txt` | App title | UTF-8, max **30** characters |
| `release/short_description.txt` | Short description | UTF-8, max **80** characters |
| `release/long_description.txt` | Full description | UTF-8, max **4000** characters |
| `release/icon.png` | Store listing icon | PNG (replaces existing icon) |
| `release/screenshots/` | Phone screenshots | `.png`, `.jpg`, or `.jpeg`, sorted alphabetically, max **8** |
| `release/data_safety*.csv` | Data Safety export (reference only) | Triggers a warning; must be uploaded manually |

## 4. Run the Workflow

1. Open the **Actions** tab in your GitHub repository.
2. Select **Upload to Google Play**.
3. Click **Run workflow**.
4. Enter:
   - `package_name` (e.g., `com.yourcompany.yourapp`)
   - `track` (`internal`, `alpha`, `beta`, or `production`)
   - `language` (default `en-US`)
5. Click **Run workflow** to upload and commit the edit session.

## 5. Important One-Time Manual Steps

- **First `.aab` upload:** Google Play requires the very first App Bundle for a new package name to be uploaded manually in Play Console before the Developer API can manage releases or edits for it.
- **Data Safety form:** The Google Play Developer API does not support submitting or importing Data Safety declarations. If you include a `release/data_safety*` file, the script logs a reminder to import the CSV manually under **Play Console → App content → Data safety**.
