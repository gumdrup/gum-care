import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import type {
  ContactInquiryDocument,
  PartnerApplicationDocument,
} from "@/lib/db/collections";
import { validateUsername } from "@/lib/username/rules";
import {
  listPartnerApplications,
  pageArchivedPartnerApplications,
  PARTNERS_INBOX_EMAIL,
  submitContactInquiry,
  submitPartnerApplication,
  SUPPORT_INBOX_EMAIL,
  updatePartnerApplicationStatus,
  type InquiriesServiceDeps,
  type InquiriesStore,
} from "./service";

function createTestDeps() {
  const inquiries: ContactInquiryDocument[] = [];
  const applications: PartnerApplicationDocument[] = [];
  const sentEmails: Array<{
    to: string;
    replyTo: string;
    subject: string;
    text: string;
  }> = [];

  const store: InquiriesStore = {
    async insertContactInquiry(doc) {
      const id = new ObjectId();
      inquiries.push({ ...doc, _id: id });
      return id.toHexString();
    },
    async insertPartnerApplication(doc) {
      const id = new ObjectId();
      applications.push({ ...doc, _id: id });
      return id.toHexString();
    },
    async listPartnerApplications() {
      return [...applications].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      );
    },
    async updatePartnerApplicationStatus(id, status, now) {
      const target = applications.find((a) => a._id?.toHexString() === id);
      if (!target) return false;
      target.status = status;
      target.updatedAt = now;
      return true;
    },
  };

  const deps: InquiriesServiceDeps = {
    store,
    mailer: {
      async sendNotification(params) {
        sentEmails.push(params);
        return true;
      },
    },
    now: () => new Date("2026-11-28T20:00:00.000Z"),
  };

  return { deps, inquiries, applications, sentEmails };
}

describe("public contact inquiries & partner store applications", () => {
  it("saves contact inquiries and emails hello@gumdrup.com with replyTo", async () => {
    const { deps, inquiries, sentEmails } = createTestDeps();

    const res = await submitContactInquiry(
      {
        name: "Ada Okonkwo",
        email: "Ada@Example.com",
        topic: "refund",
        orderReference: "ord_12345",
        message: "Hi, I had a duplicate payment on my gift order. Please help check.",
      },
      deps,
    );

    expect(res.id).toBeTruthy();
    expect(res.emailNotified).toBe(true);
    expect(inquiries).toHaveLength(1);
    expect(inquiries[0]?.email).toBe("ada@example.com");
    expect(inquiries[0]?.orderReference).toBe("ord_12345");

    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toBe(SUPPORT_INBOX_EMAIL);
    expect(sentEmails[0]?.replyTo).toBe("ada@example.com");
    expect(sentEmails[0]?.text).toContain("ord_12345");
  });

  it("saves partner applications, falls back WhatsApp to phone, emails partners@gumdrup.com, and updates status", async () => {
    const { deps, sentEmails } = createTestDeps();

    const res = await submitPartnerApplication(
      {
        storeName: "H-Medix Pharmacy",
        branchName: "Gwarinpa",
        storeType: "pharmacy",
        city: "Abuja",
        area: "Gwarinpa",
        contactName: "Chidi Eze",
        email: "manager@hmedix.example",
        phone: "+2348031234567",
        estimatedSkus: "25–50 products",
        notes: "Open daily 8am–10pm",
      },
      deps,
    );

    expect(res.emailNotified).toBe(true);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toBe(PARTNERS_INBOX_EMAIL);
    expect(sentEmails[0]?.subject).toContain("H-Medix Pharmacy");

    const listed = await listPartnerApplications(deps);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.whatsappPhone).toBe("+2348031234567");
    expect(listed[0]?.status).toBe("new");

    const updated = await updatePartnerApplicationStatus(
      listed[0]!.id,
      "onboarded",
      deps,
    );
    expect(updated).toBe(true);

    // Onboarded leaves the open queue and moves to the paged archive.
    expect(await listPartnerApplications(deps)).toHaveLength(0);
    const archived = await pageArchivedPartnerApplications(null, deps);
    expect(archived.items.map((a) => a.status)).toEqual(["onboarded"]);
    expect(archived.nextCursor).toBeNull();
  });

  it("reserves public legal, contact, and partner route slugs against username claims", () => {
    for (const slug of ["terms", "privacy", "contact", "partner", "partners"]) {
      const check = validateUsername(slug);
      expect(check.ok).toBe(false);
    }
  });
});
