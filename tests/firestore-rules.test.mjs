import fs from "node:fs";
import test from "node:test";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc } from "firebase/firestore";

const testEnv = await initializeTestEnvironment({
  projectId: "demo-pickflix-rules-test",
  firestore: {
    rules: fs.readFileSync("firestore.rules", "utf8"),
    host: "127.0.0.1",
    port: 8080,
  },
});

test.after(async () => {
  await testEnv.cleanup();
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
});

test("anonymous users can read public friend profiles", async () => {
  await seedPublicFriendProfile("PFX-FRIEND01", "user-a");

  const db = testEnv.unauthenticatedContext().firestore();

  await assertSucceeds(getDoc(doc(db, "friendProfiles", "PFX-FRIEND01")));
});

test("users cannot read another private user profile", async () => {
  await seedPrivateUser("user-a");

  const db = testEnv.authenticatedContext("user-b").firestore();

  await assertFails(getDoc(doc(db, "users", "user-a")));
});

test("signed-in users can read public friend profiles", async () => {
  await seedPublicFriendProfile("PFX-FRIEND01", "user-a");

  const db = testEnv.authenticatedContext("user-b").firestore();

  await assertSucceeds(getDoc(doc(db, "friendProfiles", "PFX-FRIEND01")));
});

test("owners can publish their own public friend profile", async () => {
  const db = testEnv.authenticatedContext("user-a").firestore();

  await assertSucceeds(setDoc(doc(db, "friendProfiles", "PFX-FRIEND01"), publicFriendProfile("PFX-FRIEND01", "user-a")));
});

test("users cannot publish a public friend profile for another uid", async () => {
  const db = testEnv.authenticatedContext("user-a").firestore();

  await assertFails(setDoc(doc(db, "friendProfiles", "PFX-FRIEND01"), publicFriendProfile("PFX-FRIEND01", "user-b")));
});

async function seedPrivateUser(uid) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "users", uid), {
      displayName: "A Viewer",
      email: "a@example.com",
      friendCode: "PFX-FRIEND01",
    });
  });
}

async function seedPublicFriendProfile(friendCode, uid) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), "friendProfiles", friendCode), publicFriendProfile(friendCode, uid));
  });
}

function publicFriendProfile(friendCode, uid) {
  return {
    uid,
    displayName: "A Viewer",
    friendCode,
    lists: {
      history: [],
    },
    updatedAt: new Date(),
  };
}
