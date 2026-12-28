import { z } from "zod";
import { AccountingError, day, text } from "./accounting/guard";
import { toDbDate } from "./delivery";

/** A call or note as staff enter it. */
export const activitySchema = z.object({
  kind: z.enum(["CALL", "NOTE"]),
  direction: z.enum(["INCOMING", "OUTGOING"]).nullish(),
  channel: z.enum(["WHATSAPP", "PHONE"]).nullish(),
  outcome: z.enum(["ANSWERED", "MISSED"]).nullish(),
  at: z.string().datetime({ offset: true, message: "Choose when the call was." }).nullish(),
  minutes: z.number({ invalid_type_error: "Enter the length in whole minutes." }).int("Enter the length in whole minutes.").min(0).max(600, "A call can be up to 600 minutes.").nullish(),
  body: text(2000),
  followUpOn: day.nullish(),
});

export function activityData(d: z.infer<typeof activitySchema>) {
  const followUpOn = d.followUpOn ? toDbDate(d.followUpOn) : null;
  if (d.kind === "NOTE") {
    if (!d.body) throw new AccountingError("Write the note first.");
    return { kind: "NOTE", direction: null, channel: null, outcome: null, minutes: null, body: d.body, followUpOn };
  }
  if (!d.direction || !d.channel || !d.outcome || !d.at) throw new AccountingError("Choose the type of call and when it was.");
  const at = new Date(Math.floor(Date.parse(d.at) / 60_000) * 60_000);
  if (+at > Date.now() + 60_000) throw new AccountingError("The call can't be in the future. Use a follow-up date instead.");
  return { kind: "CALL", direction: d.direction, channel: d.channel, outcome: d.outcome, minutes: d.outcome === "ANSWERED" ? (d.minutes ?? null) : null, body: d.body, followUpOn, at };
}
export const DUPLICATE_CALL = "A call at this time is already on this customer's card.";
