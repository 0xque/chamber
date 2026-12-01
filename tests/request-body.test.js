import assert from "node:assert/strict";
import { test } from "node:test";
import { readBoundedText } from "../src/request-body.js";
import { handleWhatsAppWebhook } from "../src/delivery-webhooks.js";

const enc = new TextEncoder();
function input(parts, headers = {}, onCancel) {
  return new Request("http://localhost/api/body-test", {
    method:"POST", duplex:"half", headers,
    body:new ReadableStream({
      pull(controller) {
        if (parts.length) controller.enqueue(parts.shift());
        else controller.close();
      },
      cancel() { onCancel?.(); }
    }, {highWaterMark:0})
  });
}
test("bounded body handles split UTF-8 at exactly the byte limit", async () => {
  const bytes = enc.encode("a₹");
  assert.equal(await readBoundedText(input([bytes.subarray(0, 2), bytes.subarray(2)]), 4), "a₹");
});
test("bounded body counts bytes before decoding and stops consuming at its limit", async () => {
  let cancelled = false;
  const body = input([enc.encode("a"),enc.encode("₹"),enc.encode("unused")], {}, () => { cancelled = true; });
  await assert.rejects(readBoundedText(body, 3), {status:413});
  assert.equal(cancelled, true);
});
test("invalid UTF-8 and invalid declared sizes fail closed; a signing BOM survives", async () => {
  await assert.rejects(readBoundedText(input([new Uint8Array([255])]), 4), {status:400});
  await assert.rejects(readBoundedText(input([enc.encode("a")], {"Content-Length":"1x"}), 4), {status:400});
  await assert.rejects(readBoundedText(input([enc.encode("a")], {"Content-Length":"5"}), 4), {status:413});
  assert.equal(await readBoundedText(input([enc.encode("\uFEFFa")]), 4), "\uFEFFa");
});
test("configured webhook without a valid signature header leaves the body unread", async () => {
  const body=input([enc.encode("{}")]);
  const result=await handleWhatsAppWebhook(body,{WHATSAPP_FIRM_ID:"fixture",WHATSAPP_APP_SECRET:"fixture-not-a-secret",WHATSAPP_WEBHOOK_VERIFY_TOKEN:"fixture"});
  assert.equal(result.status,403);
  assert.equal(body.bodyUsed,false);
});
