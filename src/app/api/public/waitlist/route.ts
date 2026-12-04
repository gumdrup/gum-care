import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { emailSchema } from "@/lib/auth/email-code";
import { joinCityWaitlist } from "@/lib/location/cities";

const waitlistBodySchema = z.object({
  name: z.string().trim().max(100, "Name is too long.").optional(),
  email: emailSchema,
  countryName: z.string().trim().max(60).optional(),
  city: z.string().trim().min(2, "Enter your city.").max(60, "City name is too long."),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const { name, email, city, countryName } = waitlistBodySchema.parse(body);
    const saved = await joinCityWaitlist({
      ...(name ? { name } : {}),
      email,
      city,
      countryName,
      userId: null,
    });
    return NextResponse.json({ ok: true, ...saved }, { status: 200 });
  } catch (error) {
    if (error instanceof ZodError) {
      return NextResponse.json(
        { error: error.issues[0]?.message ?? "Enter a valid email and city." },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: "Could not save waitlist request right now." },
      { status: 500 },
    );
  }
}
