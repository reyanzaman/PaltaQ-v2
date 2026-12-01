import NextAuth from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import prisma from "@/app/lib/prisma";

const authOptions = {
    providers: [
        GoogleProvider({
            clientId: process.env.GOOGLE_CLIENT_ID || "",
            clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
            authorization: {
                params: {
                    prompt: "consent",
                    access_type: "offline",
                    response_type: "code"
                }
            }
        }),
    ],
    secret: process.env.SECRET,
    session: {
        strategy: 'jwt',
    },
    callbacks: {
        async jwt({ token, user }: { token: any, user: any }) {
            // Persist the user ID and other relevant information in the token
            if (user) {
                token.id = user.id;
                token.email = user.email;
                token.name = user.name;
                token.image = user.image;
            }
            return token;
        },
        async session({ session, token }: { session: any, token: any }) {
            // Include user information in the session object
            session.user.id = token.id;
            session.user.email = token.email;
            session.user.name = token.name;
            session.user.image = token.image;
            return session;
        },
        async signIn({ user, account }: { user: any, account: any }) {
            const { email, name, image } = user;
            if (!email) return false;
            try {
                await prisma.user.upsert({
                    where: { email },
                    update: { ...(image ? { image } : {}), userDetails: { upsert: { create: {}, update: {} } } },
                    create: { email, name, image: image || '/default_image2.png', userDetails: { create: {} } },
                });
            } catch {
                // OAuth is still verified; private DB operations remain unavailable.
            }
            return true; // Allow sign-in to proceed
        },
    },
}

const handler = NextAuth({
    ...authOptions,
    session: {
        strategy: 'jwt' as const,
    },
});

export { handler as GET, handler as POST }
