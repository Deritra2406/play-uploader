'use strict';

const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');

const RELEASE_DIR = path.resolve(process.cwd(), 'release');
const SCREENSHOTS_DIR = path.join(RELEASE_DIR, 'screenshots');
const AAB_PATH = path.join(RELEASE_DIR, 'app-release.aab');
const ICON_PATH = path.join(RELEASE_DIR, 'icon.png');
const TITLE_PATH = path.join(RELEASE_DIR, 'title.txt');
const SHORT_DESC_PATH = path.join(RELEASE_DIR, 'short_description.txt');
const LONG_DESC_PATH = path.join(RELEASE_DIR, 'long_description.txt');

const VALID_TRACKS = ['internal', 'alpha', 'beta', 'production'];
const MAX_SCREENSHOTS = 8;

const CHAR_LIMITS = {
  title: 30,
  shortDescription: 80,
  fullDescription: 4000,
};

function readOptionalTrimmed(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  return fs.readFileSync(filePath, 'utf8').trim();
}

function getMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return null;
}

function checkDataSafetyNotice() {
  if (!fs.existsSync(RELEASE_DIR)) {
    return;
  }
  const files = fs.readdirSync(RELEASE_DIR);
  const matches = files.filter((file) =>
    file.toLowerCase().startsWith('data_safety')
  );
  if (matches.length > 0) {
    console.warn(
      `\n[WARNING] Found Data Safety file(s): ${matches.join(', ')}.`
    );
    console.warn(
      '[WARNING] Google Play Developer API does not support Data Safety form submission. Please import the CSV manually in Play Console -> App content -> Data safety.\n'
    );
  }
}

async function main() {
  const serviceAccountRaw = process.env.SERVICE_ACCOUNT_JSON;
  const packageName = (process.env.PACKAGE_NAME || '').trim();
  const track = (process.env.TRACK || 'internal').trim().toLowerCase();
  const language = (process.env.LANGUAGE || 'en-US').trim();

  if (!serviceAccountRaw) {
    throw new Error('Missing required environment variable: SERVICE_ACCOUNT_JSON');
  }
  if (!packageName) {
    throw new Error('Missing required environment variable: PACKAGE_NAME');
  }
  if (!VALID_TRACKS.includes(track)) {
    throw new Error(
      `Invalid TRACK "${track}". Expected one of: ${VALID_TRACKS.join(', ')}`
    );
  }

  let credentials;
  try {
    credentials = JSON.parse(serviceAccountRaw);
  } catch (err) {
    throw new Error(`SERVICE_ACCOUNT_JSON is not valid JSON: ${err.message}`);
  }

  console.log(`Starting Google Play upload for ${packageName}`);
  console.log(`Track: ${track} | Language: ${language}`);

  // 1. Check for Data Safety files and warn upfront
  checkDataSafetyNotice();

  // 2. Validate store listing text before opening an edit session
  const title = readOptionalTrimmed(TITLE_PATH);
  const shortDescription = readOptionalTrimmed(SHORT_DESC_PATH);
  const fullDescription = readOptionalTrimmed(LONG_DESC_PATH);

  if (title !== null && title.length > CHAR_LIMITS.title) {
    throw new Error(
      `release/title.txt exceeds ${CHAR_LIMITS.title} characters (got ${title.length}).`
    );
  }
  if (
    shortDescription !== null &&
    shortDescription.length > CHAR_LIMITS.shortDescription
  ) {
    throw new Error(
      `release/short_description.txt exceeds ${CHAR_LIMITS.shortDescription} characters (got ${shortDescription.length}).`
    );
  }
  if (
    fullDescription !== null &&
    fullDescription.length > CHAR_LIMITS.fullDescription
  ) {
    throw new Error(
      `release/long_description.txt exceeds ${CHAR_LIMITS.fullDescription} characters (got ${fullDescription.length}).`
    );
  }

  // 3. Authenticate with Google Play Developer API v3
  console.log('Authenticating with service account...');
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/androidpublisher'],
  });
  const androidpublisher = google.androidpublisher({ version: 'v3', auth });

  // 4. Open edit session
  console.log('Opening Play Store edit session...');
  const editInsertRes = await androidpublisher.edits.insert({ packageName });
  const editId = editInsertRes.data.id;
  if (!editId) {
    throw new Error('Failed to obtain an edit ID from edits.insert.');
  }
  console.log(`Edit session created (editId: ${editId})`);

  // 5. Upload App Bundle (.aab) and assign to track
  if (fs.existsSync(AAB_PATH)) {
    console.log(`Uploading App Bundle: ${AAB_PATH}`);
    const bundleRes = await androidpublisher.edits.bundles.upload({
      packageName,
      editId,
      media: {
        mimeType: 'application/octet-stream',
        body: fs.createReadStream(AAB_PATH),
      },
    });

    const versionCode = bundleRes.data.versionCode;
    if (versionCode === undefined || versionCode === null) {
      throw new Error('Bundle upload succeeded but did not return a versionCode.');
    }
    console.log(`Uploaded .aab with versionCode: ${versionCode}`);

    console.log(`Assigning versionCode ${versionCode} to track "${track}"...`);
    await androidpublisher.edits.tracks.update({
      packageName,
      editId,
      track,
      requestBody: {
        track,
        releases: [
          {
            status: 'completed',
            versionCodes: [String(versionCode)],
          },
        ],
      },
    });
    console.log(`Track "${track}" updated to completed for versionCode ${versionCode}.`);
  } else {
    console.log('No release/app-release.aab found. Skipping bundle upload.');
  }

  // 6. Update Store Listing Text
  if (title !== null || shortDescription !== null || fullDescription !== null) {
    console.log(`Updating store listing text for language "${language}"...`);

    let existingListing = {};
    try {
      const existingRes = await androidpublisher.edits.listings.get({
        packageName,
        editId,
        language,
      });
      existingListing = existingRes.data || {};
    } catch (err) {
      const status = err?.code || err?.response?.status;
      if (status !== 404) {
        throw err;
      }
      console.log(`No existing listing found for "${language}"; creating a new one.`);
    }

    const updatedListing = {
      language,
      title: title !== null ? title : existingListing.title || '',
      shortDescription:
        shortDescription !== null
          ? shortDescription
          : existingListing.shortDescription || '',
      fullDescription:
        fullDescription !== null
          ? fullDescription
          : existingListing.fullDescription || '',
    };

    await androidpublisher.edits.listings.update({
      packageName,
      editId,
      language,
      requestBody: updatedListing,
    });
    console.log('Store listing text updated.');
  } else {
    console.log('No store listing .txt files found. Skipping listing text update.');
  }

  // 7. Upload App Icon
  if (fs.existsSync(ICON_PATH)) {
    console.log('Clearing existing app icons...');
    await androidpublisher.edits.images.deleteall({
      packageName,
      editId,
      language,
      imageType: 'icon',
    });

    console.log(`Uploading new app icon: ${ICON_PATH}`);
    await androidpublisher.edits.images.upload({
      packageName,
      editId,
      language,
      imageType: 'icon',
      media: {
        mimeType: 'image/png',
        body: fs.createReadStream(ICON_PATH),
      },
    });
    console.log('App icon uploaded.');
  } else {
    console.log('No release/icon.png found. Skipping icon upload.');
  }

  // 8. Upload Phone Screenshots
  if (fs.existsSync(SCREENSHOTS_DIR)) {
    const allScreenshots = fs
      .readdirSync(SCREENSHOTS_DIR)
      .filter((file) => {
        const ext = path.extname(file).toLowerCase();
        return ['.png', '.jpg', '.jpeg'].includes(ext);
      })
      .sort((a, b) => a.localeCompare(b));

    if (allScreenshots.length > 0) {
      if (allScreenshots.length > MAX_SCREENSHOTS) {
        console.warn(
          `[WARNING] Found ${allScreenshots.length} screenshots; Google Play allows up to ${MAX_SCREENSHOTS}. Uploading the first ${MAX_SCREENSHOTS} alphabetically.`
        );
      }

      const toUpload = allScreenshots.slice(0, MAX_SCREENSHOTS);

      console.log('Clearing existing phoneScreenshots...');
      await androidpublisher.edits.images.deleteall({
        packageName,
        editId,
        language,
        imageType: 'phoneScreenshots',
      });

      for (const file of toUpload) {
        const fullPath = path.join(SCREENSHOTS_DIR, file);
        const mimeType = getMimeType(file);
        console.log(`Uploading screenshot: ${file} (${mimeType})`);
        await androidpublisher.edits.images.upload({
          packageName,
          editId,
          language,
          imageType: 'phoneScreenshots',
          media: {
            mimeType,
            body: fs.createReadStream(fullPath),
          },
        });
      }
      console.log(`Uploaded ${toUpload.length} phone screenshot(s).`);
    } else {
      console.log(
        'No .png/.jpg/.jpeg files found in release/screenshots/. Skipping screenshots.'
      );
    }
  } else {
    console.log('release/screenshots/ directory not found. Skipping screenshots.');
  }

  // 9. Commit edit session
  console.log('Committing edit session to Google Play Console...');
  const commitRes = await androidpublisher.edits.commit({
    packageName,
    editId,
  });
  console.log(
    `Success! Changes committed (editId: ${commitRes.data.id || editId}).`
  );
}

main().catch((err) => {
  console.error('\n[ERROR] Play Store upload failed:');
  console.error(err?.response?.data?.error?.message || err.message || err);
  process.exit(1);
});
