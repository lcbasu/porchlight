-- Family bridge: the family member June can ring and patch into a call on a red flag
-- (AES-GCM sealed with DATA_KEY, like the parent's number). Optional.
ALTER TABLE checkins ADD COLUMN family_phone_enc TEXT;
-- The language June speaks with the parent: 'en' | 'hi' | 'es'. Family summaries stay in English.
ALTER TABLE checkins ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
