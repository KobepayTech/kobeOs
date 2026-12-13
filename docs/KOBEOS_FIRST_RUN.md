# First-time KobeOS walkthrough

1. Open KobeOS, then choose **English** or **Kiswahili** before entering
   personal details. Kobe asks what to call you.
2. Create an account or use the existing sign-in link. Email and phone with a
   password remain available. Google, Facebook and TikTok are shown, but a
   provider that reports itself unavailable is disabled. If cloud SMS codes
   have been enabled and verified, phone signup uses a code and returning
   phone-code accounts use **Sign in with an SMS code**. **Skip for now** opens
   the read-only catalogue and does not install, charge, or create anything.
3. After sign-in, business setup is optional. Start the questionnaire, choose
   apps first, or go straight to the desktop. An existing account that already
   finished setup can go directly to its desktop on a fresh device.
4. Change language from the desktop switch or **Settings > Language**. The
   locale is shared by the supported shell, setup and Kobe assistant
   controls on this device; apps without translations remain in English.

## Release checks

Verify both paths on a new installed Windows profile, and test the standard
installed shortcut separately from an unpacked build. Do not use a real
customer account or payment for acceptance. Existing social providers should
be verified individually and handled through their own consent screens.

The cloud setting `KOBE_PHONE_OTP_ENABLED` defaults off. Before enablement,
verify the approved Beem sender and end-to-end delivery on one authorized
test handset; simulated send acceptance is not delivery. SMS does not
replace the password for existing password-based phone accounts or sign in
privileged users. Signup and returning sign-in have separate code purposes.
