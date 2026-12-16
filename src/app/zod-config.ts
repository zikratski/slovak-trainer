import { z } from 'zod';

// The Content-Security-Policy of the published app forbids code made at run time.
z.config({ jitless: true });
