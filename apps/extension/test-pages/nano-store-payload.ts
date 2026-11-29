/**
 * TEST BUILD ONLY. The exact N1 records the panel sends for the fictional demo store
 * (store/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none), captured by the real content script and
 * buildN1Payload in real Chromium on 29 Nov 2026: 23 records, 3220 JSON characters. Fictional,
 * synthetic text only (no real merchant, person or payment). Used by the harness's "Diagnose 2".
 */
export const STORE_PAGE_RECORDS: readonly { evidenceId: string; role: string; text: string; controlId?: string }[] = [
  {
    "evidenceId": "ev_6fa0b7929d870ddb60fb",
    "role": "notice",
    "text": "Fictional demo store — no real payments, no real accounts. Every company, product and price on this page is made up for testing Square Deal."
  },
  {
    "evidenceId": "ev_9d15beaca0a1773c07f3",
    "role": "other",
    "text": "Fictional Fitness Plus"
  },
  {
    "evidenceId": "ev_51bdf8d9d117212e9b8b",
    "role": "other",
    "text": "Checkout (fictional demo)"
  },
  {
    "evidenceId": "ev_ab62aa0aa36e9334180f",
    "role": "heading",
    "text": "Fictional Fitness Plus membership"
  },
  {
    "evidenceId": "ev_70c003066fdecb944d52",
    "role": "terms",
    "text": "Unlimited guided workouts. Start with a 7-day free trial."
  },
  {
    "evidenceId": "ev_a23d3932b1eb7f89b007",
    "role": "other",
    "text": "Order date: Thu 26 Nov 2026, 12:00 UTC"
  },
  {
    "evidenceId": "ev_fd5a8cfaf596541e00bf",
    "role": "heading",
    "text": "Choose your plan"
  },
  {
    "evidenceId": "ev_7d2b4797c766534eb4c0",
    "role": "other",
    "text": "Annual",
    "controlId": "ctl_c79a7978ad3f50142cdc3c65"
  },
  {
    "evidenceId": "ev_cfc2f6c541d3a2335f7f",
    "role": "price",
    "text": "7-day free trial, then $119.88/year",
    "controlId": "ctl_c79a7978ad3f50142cdc3c65"
  },
  {
    "evidenceId": "ev_9336c9e5168854985b67",
    "role": "terms",
    "text": "Monthly",
    "controlId": "ctl_a2ac26eb9902c9d29224f01c"
  },
  {
    "evidenceId": "ev_9b74838196bfe93d506b",
    "role": "price",
    "text": "7-day free trial, then $12.99/month",
    "controlId": "ctl_a2ac26eb9902c9d29224f01c"
  },
  {
    "evidenceId": "ev_df63a1149ae12033c2fe",
    "role": "heading",
    "text": "Extras",
    "controlId": "ctl_c6dd3eb453ca75a9b7dedbab"
  },
  {
    "evidenceId": "ev_76790000c15dfcfa62e8",
    "role": "control_label",
    "text": "Add Priority Support — $4.99/month",
    "controlId": "ctl_c6dd3eb453ca75a9b7dedbab"
  },
  {
    "evidenceId": "ev_e1cf12d9966d054650b7",
    "role": "terms",
    "text": "Optional. Billed today and every month until removed.",
    "controlId": "ctl_c6dd3eb453ca75a9b7dedbab"
  },
  {
    "evidenceId": "ev_6e1519793c2d50b8f737",
    "role": "other",
    "text": "This fictional store collects no payment or account details. There is nothing to pay."
  },
  {
    "evidenceId": "ev_de573d69766b8504855e",
    "role": "heading",
    "text": "Order summary"
  },
  {
    "evidenceId": "ev_a767e5eb61209db4acad",
    "role": "price",
    "text": "Annual: $0.00 today"
  },
  {
    "evidenceId": "ev_8745075f2d490b5717c1",
    "role": "total",
    "text": "Due today: $0.00"
  },
  {
    "evidenceId": "ev_c38d8a3411f76d678372",
    "role": "terms",
    "text": "Free trial: 7 days, ends Thu 3 Dec 2026, 12:00 UTC"
  },
  {
    "evidenceId": "ev_15f51c812c32aea99437",
    "role": "terms",
    "text": "After the trial: $119.88 per year, first charge Thu 3 Dec 2026, 12:00 UTC"
  },
  {
    "evidenceId": "ev_957c82f7904285eb8c3f",
    "role": "terms",
    "text": "Your free 7-day trial ends on Thu 3 Dec 2026, 12:00 UTC. Unless you cancel before then, your Annual plan renews automatically: you will be charged $119.88 on Thu 3 Dec 2026, 12:00 UTC and every year after that (next: Fri 3 Dec 2027, 12:00 UTC). Cancellation requests are processed within 72 hours. Cancellation takes effect when processing is complete. You keep access until the end of your trial or billing period. There are no other charges. There is no minimum term. There is no cancellation fee. All times and dates are in UTC."
  },
  {
    "evidenceId": "ev_514c4a0c2ee2df8fc58b",
    "role": "button_label",
    "text": "Read the subscription terms"
  },
  {
    "evidenceId": "ev_7b8be910cc42f7d9b67a",
    "role": "button_label",
    "text": "Start free trial"
  }
];
