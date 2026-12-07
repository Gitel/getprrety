// Baseline for the quiz + onboarding chain (T-B2): the landing (QuizIntro) -> Quiz
// (every question type) -> Loading -> Profile -> SignUp / SkinTiming -> SkinSelfie ->
// ShelfPhotos -> Notifications -> Home. A signed-out visitor boots straight on the landing;
// SignUp is only reachable after the quiz.
//
// These tests lock in what the app does TODAY. The analysis service (Railway) answers 503 by
// default, so after the quiz the app shows its built-in fallback plan with the fallback banner.
import { test, expect } from './support/test.js';
import { FIRST_TIME_USER } from './support/fixtures-data.js';
import { backButton } from './support/nav.js';
import { NAME, walkQuizToLoading, expectProfileAfterQuiz } from './support/quiz.js';

// The quiz has timed screens (greeting 2 s, four chapter interstitials 2.2 s each, Loading about
// 5 s), so a full walk takes 25-40 s. Give every test plenty of room.
test.setTimeout(180_000);

// ---- helpers ---------------------------------------------------------------------------------

// Exact-text locator (getByText is a "contains" match by default, which would also match
// "Continue" inside longer texts).
const text = (page, value) => page.getByText(value, { exact: true });

// Makes the signed-in user a FIRST-TIME user: no saved analysis (so the app opens on QuizIntro)
// and no skincareTiming (so the Profile call-to-action leads to the onboarding chain instead of
// Home). Uses the shared mock user override.
function makeFirstTimeUser(mock) {
  mock.set({ analysis: null, user: FIRST_TIME_USER });
}

// Signed-out entry: the app boots straight on QuizIntro (the landing, no ?ref=).
async function openQuizIntro(page, t) {
  await page.goto('/');
  await expect(text(page, t('quiz:welcome.cta'))).toBeVisible();
}


// ---- tests -----------------------------------------------------------------------------------

test.describe('signed out (anonymous quiz-first path)', () => {
  test('QuizIntro is the root screen (no Back control); the Quiz screen has no Back control either', async ({ page, t }) => {
    await openQuizIntro(page, t);
    // Nothing sits beneath the landing, so there is nothing to go back to.
    await expect(backButton(page, t)).toHaveCount(0);

    // Start the quiz: the first question has no Back control.
    await text(page, t('quiz:welcome.cta')).click();
    await expect(text(page, t('quiz:name.question'))).toBeVisible();
    await expect(backButton(page, t)).toHaveCount(0);
  });

  // Regression: the shelf question offered 9 slots, but the analysis server rejects more than
  // 5 shelf photos, so a 6th photo always ended in the fallback plan. The quiz must stop at 5,
  // and all 5 must reach the analysis request.
  test('replaces an unreadable photo and sends bounded JPEGs with all 5 shelf photos', async ({ page, mock, t }) => {
    // Smallest valid PNG (1x1 px). The app decodes it, so it must be a real image.
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    // The "upload from gallery" button of the next free shelf slot (only that slot has one).
    const uploadButton = () => text(page, '🖼');
    // The remove badge shown on each filled shelf slot.
    const removeBadges = () => text(page, '✕');

    const photoError = () => page.getByRole('alert').filter({ hasText: t('quiz:ui.photoPreparationError') });
    await openQuizIntro(page, t);
    const original = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 2400;
      canvas.height = 1800;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#B17F69';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await walkQuizToLoading(page, t, {
      atPhotos: async () => {
        const upload = text(page, t('quiz:ui.upload')).first();
        const choose = async file => {
          const chooser = page.waitForEvent('filechooser');
          await upload.click();
          await (await chooser).setFiles(file);
        };
        await choose({ name: 'broken.heic', mimeType: 'image/heic', buffer: Buffer.from('not an image') });
        await expect(photoError()).toBeVisible();
        await expect(text(page, t('quiz:ui.photoAdded'))).toHaveCount(0);
        await choose({ name: 'front.png', mimeType: 'image/png', buffer: Buffer.from(original, 'base64') });
        await expect(text(page, t('quiz:ui.photoAdded'))).toBeVisible();
        await expect(photoError()).toHaveCount(0);
        await text(page, t('quiz:ui.continue')).click();
      },
      atShelf: async () => {
        const removedPhoto = page.waitForEvent('filechooser');
        await uploadButton().click();
        await (await removedPhoto).setFiles({ name: 'remove-this.png', mimeType: 'image/png', buffer: Buffer.from(original, 'base64') });
        await expect(removeBadges()).toHaveCount(1);
        await removeBadges().first().click();
        await expect(removeBadges()).toHaveCount(0);
        for (let i = 0; i < 5; i++) {
          // The button clicks a hidden <input type="file">; Playwright answers its file chooser.
          const chooser = page.waitForEvent('filechooser');
          await uploadButton().click();
          await (await chooser).setFiles({ name: `shelf-${i}.png`, mimeType: 'image/png', buffer: PNG });
          await expect(removeBadges()).toHaveCount(i + 1);
        }
        // Five photos fill every slot: there is no 6th slot to add to.
        await expect(uploadButton()).toHaveCount(0);
        await text(page, t('quiz:ui.continue')).click();
      },
    });

    // The skin scan still gets the original, while analysis gets a compressed JPEG copy.
    const scan = mock.lastCall('POST', '/api/skin-scan/init').body;
    expect(scan.photos[0]).toMatchObject({ angle: 'front', contentType: 'image/png', base64: original });
    await expect.poll(() => mock.callsTo('POST', '/api/ai/analyze-skin').length).toBe(1);
    const { images, quizAnswers } = mock.lastCall('POST', '/api/ai/analyze-skin').body;
    const shelf = images.filter(image => image.angle === 'shelf');
    expect(shelf).toHaveLength(5);
    // The removed large shelf photo must not linger in the compressed copies.
    for (const { base64 } of shelf) expect(Buffer.from(base64, 'base64').length).toBeLessThan(4096);
    expect(images).toHaveLength(6);
    expect(quizAnswers).not.toHaveProperty('analysisPhotos');
    for (const { mediaType, base64 } of images) {
      expect(mediaType).toBe('image/jpeg');
      expect(Buffer.from(base64, 'base64').length).toBeLessThanOrEqual(600 * 1024);
    }
    const front = images.find(image => image.angle === 'front');
    const dimensions = await page.evaluate(async base64 => {
      const image = new Image();
      image.src = `data:image/jpeg;base64,${base64}`;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, front.base64);
    expect(dimensions).toEqual([1600, 1200]);
  });

  test('full quiz -> Loading -> Profile with fallback banner -> SignUp (Back returns to Profile) -> account created -> onboarding', async ({ page, mock, t }) => {
    await openQuizIntro(page, t);
    await walkQuizToLoading(page, t);

    // Loading has no Back control.
    await expect(backButton(page, t)).toHaveCount(0);

    // Railway answers 503 -> the app builds the fallback plan and shows the banner on Profile.
    await expectProfileAfterQuiz(page, t);

    // Nobody is signed in, so nothing is saved yet.
    expect(mock.callsTo('POST', '/api/analysis')).toHaveLength(0);

    // Profile call-to-action, signed out -> SignUp (the after-quiz variant of the button).
    await text(page, t('profile:cta')).click();
    await expect(text(page, t('auth:signup.ctaAfterQuiz'))).toBeVisible();

    // SignUp Back pops exactly one screen: Profile (not Loading).
    await backButton(page, t).click();
    await expectProfileAfterQuiz(page, t);
    await expect(text(page, t('auth:signup.ctaAfterQuiz'))).toHaveCount(0);

    // Sign up for real: the account is created, the analysis is saved ONCE, SkinTiming opens.
    await text(page, t('profile:cta')).click();
    await page.getByPlaceholder(t('auth:signup.emailPlaceholder')).fill('dana@example.test');
    await page.getByPlaceholder(t('auth:signup.passwordPlaceholder')).fill('password123');
    await text(page, t('auth:signup.ctaAfterQuiz')).click();
    await expect(text(page, t('onboarding:timing.headline'))).toBeVisible();
    // SkinTiming was opened with navigate() on top of SignUp, so Back returns to SignUp.
    await backButton(page, t).click();
    await expect(text(page, t('auth:signup.ctaAfterQuiz'))).toBeVisible();

    expect(mock.callsTo('POST', '/api/auth/signup')).toHaveLength(1);
    expect(mock.lastCall('POST', '/api/auth/signup').body).toMatchObject({ email: 'dana@example.test' });
    await expect.poll(() => mock.callsTo('POST', '/api/analysis').length).toBe(1);
    const saved = mock.lastCall('POST', '/api/analysis').body;
    expect(saved.quizAnswers).toMatchObject({ name: NAME, gender: 'she', top_concern: 'acne' });
    expect(saved.source).toBe('fallback');
  });
});

test.describe('signed in, first-time user (no analysis, no skincareTiming)', () => {
  test.use({ signedIn: true });

  test('holding the analysis keeps Loading on screen until it is released, then Profile', async ({ page, mock, t }) => {
    makeFirstTimeUser(mock);
    mock.holdAnalysis(); // the analysis request now stays open

    await page.goto('/');
    // No analysis and a signed-in user -> the app opens on QuizIntro (no Back: nothing under it).
    await expect(text(page, t('quiz:welcome.cta'))).toBeVisible();
    await expect(backButton(page, t)).toHaveCount(0);

    await walkQuizToLoading(page, t);

    // Anchor: the check mark (U+2713) is shown on every FINISHED stage. Loading has 4 stages,
    // 1.4 s each, so 3 check marks means the LAST stage is now active (the hold starts here).
    const checkMarks = text(page, String.fromCharCode(0x2713));
    await expect(checkMarks).toHaveCount(3, { timeout: 15_000 });
    // Proving that something does NOT happen needs a real wait. The 700 ms reveal only starts
    // after the request answers, so wait well past one stage length and check we are still held.
    await page.waitForTimeout(2_000);
    await expect(checkMarks).toHaveCount(3);
    await expect(text(page, t('quiz:loading.done'))).toHaveCount(0);
    await expect(text(page, t('quiz:loading.subtitle'))).toBeVisible();
    await expect(text(page, t('profile:cta'))).toHaveCount(0);
    await expect(backButton(page, t)).toHaveCount(0);
    // The result is not saved before the analysis finishes.
    expect(mock.callsTo('POST', '/api/analysis')).toHaveLength(0);

    await mock.releaseAnalysis();
    await expectProfileAfterQuiz(page, t);
    await expect.poll(() => mock.callsTo('POST', '/api/analysis').length).toBe(1);
  });

  test('quiz -> Profile -> SkinTiming -> SkinSelfie -> ShelfPhotos -> Notifications -> Home; analysis saved once; Back buttons pop one screen', async ({ page, mock, t }) => {
    makeFirstTimeUser(mock);

    await page.goto('/');
    await walkQuizToLoading(page, t);
    await expectProfileAfterQuiz(page, t);

    // The analysis is sent exactly once (by Loading, because the user is signed in), with the answers.
    await expect.poll(() => mock.callsTo('POST', '/api/analysis').length).toBe(1);
    const saved = mock.lastCall('POST', '/api/analysis').body;
    expect(saved.quizAnswers).toMatchObject({
      name: NAME, gender: 'she', work_environment: 'office', tone: 'III', top_concern: 'acne',
      skin_goals: ['acne', 'redness'], stress: 7, event: 'wedding',
    });
    expect(saved.source).toBe('fallback');
    // Decision 2: a signed-in user gets no consent stamp on the landing (the fields are sent as null).
    expect(saved.quizAnswers.consentVersion).toBeNull();
    expect(saved.quizAnswers.consentAcceptedAt).toBeNull();
    expect(saved.era).toBeTruthy();
    // No sign-up call: the user was already signed in.
    expect(mock.callsTo('POST', '/api/auth/signup')).toHaveLength(0);

    // Signed in but never answered SkinTiming -> the call-to-action starts the onboarding chain.
    await text(page, t('profile:cta')).click();
    await expect(text(page, t('onboarding:timing.headline'))).toBeVisible();

    // SkinTiming Back pops one screen: Profile. Then go forward again.
    await backButton(page, t).click();
    await expectProfileAfterQuiz(page, t);
    await text(page, t('profile:cta')).click();
    await expect(text(page, t('onboarding:timing.headline'))).toBeVisible();

    // "Let's go" needs a choice; it saves the choice and opens SkinSelfie.
    await text(page, t('onboarding:timing.night')).click();
    await text(page, t('onboarding:timing.cta')).click();
    await expect(text(page, t('onboarding:selfie.title'))).toBeVisible();
    expect(mock.lastCall('PATCH', '/api/profile').body).toEqual({ skincareTiming: 'night' });

    // SkinSelfie (web): no camera, just Continue. It has no Back control today.
    await expect(backButton(page, t)).toHaveCount(0);
    await text(page, t('onboarding:selfie.cta')).click();

    // ShelfPhotos: skip with no photo. It has no Back control today.
    await expect(text(page, t('onboarding:shelf.title'))).toBeVisible();
    await expect(backButton(page, t)).toHaveCount(0);
    await text(page, t('onboarding:shelf.skip')).click();

    // Notifications: Back pops one screen (ShelfPhotos); then forward again.
    await expect(text(page, t('onboarding:notifications.title'))).toBeVisible();
    await backButton(page, t).click();
    await expect(text(page, t('onboarding:shelf.title'))).toBeVisible();
    await expect(text(page, t('onboarding:notifications.title'))).toHaveCount(0);
    await text(page, t('onboarding:shelf.skip')).click();

    // Notifications are not granted on the web -> "Set up later" goes on to Home.
    await text(page, t('onboarding:notifications.ctaLater')).click();
    await expect(text(page, t('home:greeting.morning'))).toBeVisible();
    // Home has the menu button and no Back control.
    await expect(page.getByRole('button', { name: t('menu:open'), exact: true })).toBeVisible();
    await expect(backButton(page, t)).toHaveCount(0);

    // Still exactly one analysis save after the whole chain.
    expect(mock.callsTo('POST', '/api/analysis')).toHaveLength(1);
  });
});
