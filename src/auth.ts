import { PeerDatabase } from "./database.js";

/**
 * Generate a cryptographically secure random token
 */
export function generateToken(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Hash a password using Bun's built-in password hashing
 */
export async function hashPassword(password: string): Promise<string> {
  return await Bun.password.hash(password, {
    algorithm: "bcrypt",
    cost: 10,
  });
}

/**
 * Verify a password against a hash
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return await Bun.password.verify(password, hash);
}

/**
 * Validate email format
 */
export function validateEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

/**
 * Validate call sign format (alphanumeric, hyphens, underscores, 3-20 chars)
 */
export function validateCallSign(callSign: string): boolean {
  const callSignRegex = /^[a-zA-Z0-9_-]{3,20}$/;
  return callSignRegex.test(callSign);
}

/**
 * Validate password strength (min 8 chars, at least one letter and one number)
 */
export function validatePassword(password: string): { valid: boolean; error?: string } {
  if (password.length < 8) {
    return { valid: false, error: "Password must be at least 8 characters long" };
  }
  if (!/[a-zA-Z]/.test(password)) {
    return { valid: false, error: "Password must contain at least one letter" };
  }
  if (!/[0-9]/.test(password)) {
    return { valid: false, error: "Password must contain at least one number" };
  }
  return { valid: true };
}

/**
 * Authentication service
 */
export class AuthService {
  private db: PeerDatabase;

  constructor(db: PeerDatabase) {
    this.db = db;
  }

  /**
   * Create initial admin user (setup wizard)
   */
  async createInitialAdmin(email: string, callSign: string, password: string): Promise<{ success: boolean; error?: string; userId?: number; token?: string }> {
    // Check if admin users already exist
    if (this.db.hasAdminUsers()) {
      return { success: false, error: "Admin users already exist. Use signup instead." };
    }

    // Validate inputs
    if (!validateEmail(email)) {
      return { success: false, error: "Invalid email format" };
    }

    if (!validateCallSign(callSign)) {
      return { success: false, error: "Call sign must be 3-20 characters, alphanumeric with hyphens/underscores" };
    }

    const passwordValidation = validatePassword(password);
    if (!passwordValidation.valid) {
      return { success: false, error: passwordValidation.error };
    }

    // Check if email or call sign already exists
    const existingUser = this.db.getUserByEmail(email);
    if (existingUser) {
      return { success: false, error: "Email already registered" };
    }

    const existingCallSign = this.db.getUserByCallSign(callSign);
    if (existingCallSign) {
      return { success: false, error: "Call sign already taken" };
    }

    // Hash password and generate token
    const passwordHash = await hashPassword(password);
    const apiToken = generateToken();

    // Create user as admin
    let userId: number;
    try {
      userId = this.db.createUser(email, callSign, passwordHash, apiToken, true);
      console.log("[auth] Created user with ID:", userId);
      if (!userId || userId === 0 || isNaN(userId)) {
        console.error("[auth] Invalid userId returned:", userId);
        return { success: false, error: `Failed to create user account: invalid userId ${userId}` };
      }
    } catch (error) {
      console.error("[auth] Error creating user:", error);
      // Check if user was created despite error (race condition)
      const checkUser = this.db.getUserByEmail(email);
      if (checkUser) {
        userId = checkUser.id;
        console.log("[auth] User exists after error, using existing ID:", userId);
      } else {
        return { success: false, error: error instanceof Error ? error.message : "Failed to create user account" };
      }
    }

    // Create session (7 days expiration)
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    const sessionToken = generateToken();
    
    try {
      this.db.createSession(userId, sessionToken, expiresAt);
    } catch (error) {
      console.error("[auth] Error creating session:", error);
      return { success: false, error: "Failed to create session" };
    }

    // Log activity
    this.db.logActivity("initial_admin_created", callSign, JSON.stringify({ email }));

    return { success: true, userId, token: sessionToken };
  }

  /**
   * Sign up a new user (regular user, not admin)
   */
  async signup(email: string, callSign: string, password: string): Promise<{ success: boolean; error?: string; userId?: number; token?: string }> {
    // Validate inputs
    if (!validateEmail(email)) {
      return { success: false, error: "Invalid email format" };
    }

    if (!validateCallSign(callSign)) {
      return { success: false, error: "Call sign must be 3-20 characters, alphanumeric with hyphens/underscores" };
    }

    const passwordValidation = validatePassword(password);
    if (!passwordValidation.valid) {
      return { success: false, error: passwordValidation.error };
    }

    // Check if email or call sign already exists
    const existingUser = this.db.getUserByEmail(email);
    if (existingUser) {
      return { success: false, error: "Email already registered" };
    }

    const existingCallSign = this.db.getUserByCallSign(callSign);
    if (existingCallSign) {
      return { success: false, error: "Call sign already taken" };
    }

    // Hash password and generate token
    const passwordHash = await hashPassword(password);
    const apiToken = generateToken();

    // Create user (regular user, not admin)
    let userId: number;
    try {
      userId = this.db.createUser(email, callSign, passwordHash, apiToken, false);
      if (!userId || userId === 0) {
        return { success: false, error: "Failed to create user account" };
      }
    } catch (error) {
      console.error("[auth] Error creating user:", error);
      return { success: false, error: error instanceof Error ? error.message : "Failed to create user account" };
    }

    // Create session (7 days expiration)
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    const sessionToken = generateToken();
    
    try {
      this.db.createSession(userId, sessionToken, expiresAt);
    } catch (error) {
      console.error("[auth] Error creating session:", error);
      return { success: false, error: "Failed to create session" };
    }

    // Log activity
    this.db.logActivity("user_signup", callSign, JSON.stringify({ email }));

    return { success: true, userId, token: sessionToken };
  }

  /**
   * Login a user
   */
  async login(emailOrCallSign: string, password: string): Promise<{ success: boolean; error?: string; token?: string; user?: any }> {
    // Find user by email or call sign
    let user = this.db.getUserByEmail(emailOrCallSign);
    if (!user) {
      user = this.db.getUserByCallSign(emailOrCallSign);
    }

    if (!user) {
      return { success: false, error: "Invalid credentials" };
    }

    // Verify password
    const isValid = await verifyPassword(password, user.passwordHash);
    if (!isValid) {
      return { success: false, error: "Invalid credentials" };
    }

    // Create session
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);
    const sessionToken = generateToken();
    this.db.createSession(user.id, sessionToken, expiresAt);

    // Update last login
    this.db.updateLastLogin(user.id);

    // Log activity
    this.db.logActivity("user_login", user.callSign, null);

    return {
      success: true,
      token: sessionToken,
      user: {
        id: user.id,
        email: user.email,
        callSign: user.callSign,
        isAdmin: user.isAdmin === 1,
      },
    };
  }

  /**
   * Validate a session token
   */
  validateToken(token: string): { valid: boolean; user?: any } {
    const session = this.db.validateSession(token);
    if (!session) {
      return { valid: false };
    }

    return {
      valid: true,
      user: {
        id: session.userId,
        email: session.email,
        callSign: session.callSign,
        isAdmin: session.isAdmin === 1,
      },
    };
  }

  /**
   * Logout (invalidate session)
   */
  logout(token: string): void {
    this.db.deleteSession(token);
  }
}
