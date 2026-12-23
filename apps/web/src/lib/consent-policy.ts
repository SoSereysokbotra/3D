// Bump `version` here and CONSENT_POLICY_VERSION in the API together whenever the
// text changes. The API rejects consent given to any other version.
// PLACEHOLDER TEXT: have a lawyer review it before real users see it.
export const CONSENT_POLICY = {
  version: "2026-12-draft",
  points: [
    "Your photo is used only to create your 3D avatar.",
    "The photo and avatar are stored until you delete them. You can do that at any time with “Delete my data”.",
    "A record that you gave consent is kept, without your photo.",
  ],
  agreement: "I agree to my photo being processed to create a 3D avatar.",
} as const;
