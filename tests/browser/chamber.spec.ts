import {test,expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {createHmac} from "node:crypto";

function currentTotp(secret:string){
 const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
 const clean=secret.replace(/[^A-Z2-7]/gi,"").toUpperCase();
 let buffer=0,bits=0,bytes:number[]=[];
 for(const char of clean){
  buffer=(buffer<<5)|alphabet.indexOf(char);bits+=5;
  if(bits>=8){bytes.push((buffer>>(bits-8))&255);bits-=8}
 }
 const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30_000)));
 const hmac=createHmac("sha1",Buffer.from(bytes)).update(counter).digest();
 return String((hmac.readUInt32BE(hmac[19]&15)&0x7fffffff)%1_000_000).padStart(6,"0");
}
test.describe.configure({mode:"serial"});
test("Fictional preview supports keyboard navigation and command search",async({page})=>{
 await page.goto("/?preview=1");
 await expect(page.getByText("SAMPLE DATA · READ ONLY")).toBeVisible();
 await expect(page.getByRole("main")).toBeVisible();
 await page.keyboard.press("g");await page.keyboard.press("c");
 await expect(page.getByRole("heading",{name:"Client Master"})).toBeVisible();
 await page.keyboard.press("Control+k");
 await expect(page.getByRole("dialog",{name:"Search Chamber"})).toBeVisible();
 await page.getByRole("combobox").fill("work board");
 await expect(page.getByRole("option",{name:/Work Board/i}).first()).toBeVisible();
 await page.keyboard.press("Escape");
 await page.keyboard.press("?");
 await expect(page.getByRole("dialog",{name:"Chamber keyboard shortcut guide"})).toBeVisible();
 await page.keyboard.press("Escape");
 await expect(page.getByRole("dialog",{name:"Chamber keyboard shortcut guide"})).toHaveCount(0);
 await page.keyboard.press("F10");
 await page.locator(".tp-gateway-menu").getByRole("button",{name:"Data Request"}).click();
 await expect(page.getByText("WhatsApp message preview")).toBeVisible();
 await page.keyboard.press("F10");
 await page.locator(".tp-gateway-menu").getByRole("button",{name:"Data Received"}).click();
 await expect(page.getByText("Status (Y N P A)")).toBeVisible();
});
test("Anonymous client-upload link reveals no data before verification",async({page})=>{
 await page.goto("/#/portal/"+("a".repeat(64)));
 await expect(page.getByRole("heading",{name:"Secure document access"})).toBeVisible();
 await expect(page.getByText("Confidential upload portal")).toBeVisible();
 await expect(page.getByText(/Shah & Co/)).toHaveCount(0);
 const violations=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
 expect(violations.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.length}))).toEqual([]);
});
test("Principal and preparer complete the filing lifecycle from the Gateway",async({page,request,browser})=>{
 test.setTimeout(90000);
 const origin="http://127.0.0.1:8787";
 const setup=await request.post(origin+"/api/setup",{
  headers:{"Origin":origin,"X-Setup-Token":"test-setup-token-123456789","Content-Type":"application/json"},
  data:{firm:"Browser QA and Co",name:"Browser Principal",email:"principal@browser.test",password:"browser-test-password-123"}
 });
 expect(setup.status()).toBe(201);
 await page.goto("/");
 await expect(page.getByRole("heading",{name:"Sign in to Chamber"})).toBeVisible();
 await page.locator('[name="email"]').fill("principal@browser.test");
 await page.locator('[name="password"]').fill("browser-test-password-123");
 await page.getByRole("button",{name:"Sign in",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Secure your Chamber account"})).toBeVisible();
 const secret=await page.locator(".chamber-mfa-secret code").innerText();
 await page.locator("#totp-code").fill(currentTotp(secret));
 await page.getByRole("button",{name:"Finish secure setup"}).click();
 await expect(page.locator(".tp-gateway-menu .tp-panel-title")).toHaveText("Gateway of Chamber");
 await page.locator(".tp-gateway-menu").getByRole("button",{name:"Clients",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Client Master"})).toBeVisible();
 await page.getByRole("button",{name:"New client",exact:true}).click();
 await page.locator('form [name="name"]').fill("Browser Test Enterprises");
 await page.locator('form [name="category"]').selectOption("Business");
 await page.getByRole("button",{name:"Save record"}).click();
 await expect(page.getByText("Browser Test Enterprises")).toBeVisible();
 await page.keyboard.press("F10");
 await page.locator(".tp-gateway-menu").getByRole("button",{name:"Compliance Types"}).click();
 await expect(page.getByRole("heading",{name:"Compliance Calendar"})).toBeVisible();
 await expect(page.getByText("Calendar rules and starter services")).toBeVisible();
 await page.keyboard.press("Control+k");
 await page.getByRole("dialog",{name:"Search Chamber"}).getByRole("combobox").fill("Firm Setup");
 await page.getByRole("option",{name:/Firm Setup/i}).first().click();
 await expect(page.getByRole("heading",{name:"Set up your CA firm"})).toBeVisible();
 await page.keyboard.press("Control+k");
 await page.getByRole("dialog",{name:"Search Chamber"}).getByRole("combobox").fill("Security Audit");
 await page.getByRole("option",{name:/Security Audit/i}).first().click();
 await expect(page.getByRole("heading",{name:"Security Audit"})).toBeVisible();
 await page.keyboard.press("F10");
 await page.locator(".tp-gateway-menu").getByRole("button",{name:"Staff",exact:true}).click();
 await page.getByRole("button",{name:"Add staff"}).click();
 const staffForm=page.getByRole("dialog",{name:"Add firm member"});
 await staffForm.getByLabel("Full name").fill("Browser Preparer");
 await staffForm.getByLabel("Work email").fill("preparer@browser.test");
 await staffForm.getByLabel("Initial password").fill("browser-preparer-password-123");
 await staffForm.getByLabel("Role").selectOption("staff");
 await staffForm.getByRole("button",{name:"Save record"}).click();
 await expect(staffForm).toHaveCount(0);
 await page.keyboard.press("F10");
 await page.keyboard.press("Alt+n");
 const assignment=page.getByRole("dialog",{name:"New assignment"});
 await assignment.getByLabel("Client",{exact:true}).selectOption({label:"Browser Test Enterprises"});
 await assignment.getByLabel("Work title").fill("Synthetic filing lifecycle");
 await assignment.getByLabel("Service (GST / TDS / Audit)").fill("Fictional service");
 await assignment.getByLabel("Assignee").selectOption({label:"Browser Preparer"});
 await assignment.getByLabel("Reviewer").selectOption({label:"Browser Principal"});
 await assignment.getByLabel("Requires portal filing confirmation").check();
 await assignment.getByRole("button",{name:"Save record"}).click();
 await expect(assignment).toHaveCount(0);
 await page.getByRole("button",{name:"Refresh queue"}).click();
 const desk=page.getByRole("region",{name:"Firm Desk"});
 await expect(desk.getByRole("row",{name:/Synthetic filing lifecycle/})).toContainText("Start preparation");
 await page.keyboard.press("/");
 await expect(desk.getByRole("textbox",{name:"Find assignments"})).toBeFocused();
 await desk.getByRole("textbox",{name:"Find assignments"}).fill("synthetic filing");
 await page.keyboard.press("Enter");
 const deskTask=desk.getByRole("button",{name:"Synthetic filing lifecycle"});
 await deskTask.focus();
 await page.keyboard.press("Enter");
 await expect(page.getByRole("heading",{name:"Synthetic filing lifecycle"})).toBeVisible();
 await page.getByLabel("Document name").fill("Fictional invoice register");
 await page.getByRole("button",{name:"Add requirement"}).click();
 await expect(page.getByText("Chase owner:")).toContainText("Browser Preparer");
 await page.getByRole("button",{name:"Back to Firm Desk"}).click();
 await desk.getByLabel("Queue").selectOption("chase");
 await expect(desk.getByRole("row",{name:/Synthetic filing lifecycle/})).toContainText("Chase documents (1)");

 const staffPage=await browser.newPage();
 try{
  await staffPage.goto(origin);
  await staffPage.getByLabel("Work email").fill("preparer@browser.test");
  await staffPage.getByLabel("Password",{exact:true}).fill("browser-preparer-password-123");
  await staffPage.getByRole("button",{name:"Sign in",exact:true}).click();
  await staffPage.getByRole("button",{name:"Synthetic filing lifecycle"}).click();
  await staffPage.getByRole("button",{name:"Submit for review"}).click();
  await expect(staffPage.getByRole("alert")).toContainText("Receive the required client information");
  await expect(staffPage.getByLabel("Update Fictional invoice register").locator("option[value=verified]")).toHaveCount(0);
  await staffPage.getByLabel("Update Fictional invoice register").selectOption("requested");
  await expect(staffPage.getByLabel("Update Fictional invoice register")).toHaveValue("requested");
  await staffPage.getByLabel("Update Fictional invoice register").selectOption("received");
  await expect(staffPage.getByLabel("Update Fictional invoice register")).toHaveValue("received");
  await staffPage.getByRole("button",{name:"Submit for review"}).click();
  await expect(staffPage.getByRole("button",{name:"Submit for review"})).toHaveCount(0);
  await expect(staffPage.getByRole("button",{name:"Approve"})).toHaveCount(0);

  await desk.getByLabel("Queue").selectOption("review");
  await expect(desk.getByRole("row",{name:/Synthetic filing lifecycle/})).toContainText("Browser Principal");
  await deskTask.click();
  await page.getByRole("button",{name:"Approve"}).click();
  await expect(page.getByRole("alert")).toContainText("Verify or explicitly waive all required client information");
  await page.getByLabel("Update Fictional invoice register").selectOption("verified");
  await expect(page.getByLabel("Update Fictional invoice register")).toHaveValue("verified");
  await page.getByRole("button",{name:"Approve"}).click();
  const filing=page.getByRole("region",{name:"Filing"});
  await expect(filing.getByText("Awaiting filing confirmation")).toBeVisible();
  await page.reload();
  await expect(filing.getByText("Awaiting filing confirmation")).toBeVisible();
  await filing.getByLabel("Confirm filing using the portal acknowledgement").check();
  await filing.getByLabel("Portal acknowledgement reference").fill("SYNTHETIC-ACK-001");
  await filing.getByLabel("Filing date").fill("2026-01-01");
  await filing.getByLabel("Evidence location").fill("Fictional archive/receipt.pdf");
  await filing.getByRole("button",{name:"Confirm filing",exact:true}).click();
  await expect(filing.getByText("Filing confirmation · SYNTHETIC-ACK-001")).toBeVisible();
  await expect(filing.getByText(/Recorded by Browser Principal/)).toBeVisible();
  await page.reload();
  await expect(filing.getByText("Filed",{exact:true})).toBeVisible();
  await page.keyboard.press("Escape");
  await desk.getByLabel("Queue").selectOption("filed");
  await expect(desk.getByRole("row",{name:/Synthetic filing lifecycle/})).toContainText("Filed");
 }finally{await staffPage.close()}

});
test("Small screen keeps essential navigation operable",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto("/?preview=1");
 await expect(page.locator(".tp-topbar")).toBeVisible();
 await expect(page.locator(".tp-gateway-menu")).toBeVisible();
 await page.getByRole("button",{name:"F9: Tasks"}).click();
 await expect(page.locator(".tp-task-sheet .tp-panel-title")).toHaveText("Task Allocation");
});
