export type UserRole =
  | 'admin'
  | 'public'
  | 'tournament-admin'
  | 'super-admin'
  | 'referee'
  | 'staff';

export type Permission =
  | 'tournament.overview'
  | 'tournament.participants'
  | 'tournament.players'
  | 'tournament.tshirt-distribution'
  | 'tournament.teams'
  | 'tournament.spin-wheel'
  | 'tournament.matches'
  | 'tournament.matches.write'
  | 'tournament.results'
  | 'tournament.finance'
  | 'tournament.users'
  | 'tournament.testimonials'
  | 'tournament.chess.pair'
  | 'tournament.chess.approve'
  | 'tournament.chess.round-control';

export interface Role {
  id: string;
  slug: string;
  name: string;
  description: string;
  permissions: Permission[];
  isSystem: boolean;
  createdAt: Date;
  updatedAt?: Date;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  profilePhotoUrl?: string;
  assignedTournaments?: string[];
  /** Role slugs assigned per tournament (e.g. referee, registration-manager). */
  tournamentRoles?: Record<string, string[]>;
  /** Denormalized permissions per tournament for Firestore rules and fast checks. */
  tournamentPermissions?: Record<string, Permission[]>;
  createdAt: Date;
  updatedAt?: Date;
  lastLoginAt?: Date;
  createdBy?: string;
  isActive?: boolean;
  fcmToken?: string;
  fcmTokenUpdatedAt?: Date;
  /** How this account was created. */
  authProvider?: 'password' | 'google';
  /**
   * Chess arbiter section scope per tournament.
   * Empty/missing = all sections (organizer/chief). Listed ids = only those sections.
   */
  assignedChessSections?: Record<string, string[]>;
}

export interface Notification {
  id: string;
  userId: string; // User who should receive this notification
  title: string;
  body: string;
  type: 'tournament' | 'registration' | 'system' | 'other';
  read: boolean;
  data?: {
    tournamentId?: string;
    registrationId?: string;
    [key: string]: string | undefined;
  };
  createdAt: Date;
  readAt?: Date;
}

export interface PaymentAccount {
  name: string;   // Recipient name (e.g. "City Sports Club - Badminton")
  number: string; // UPI ID, phone, or account number
}

export interface TournamentContact {
  name: string;
  phone: string;
}

export type SportType = 'badminton' | 'table-tennis' | 'volleyball' | 'throw-ball' | 'chess';
export type TournamentType = 'individual' | 'team' | 'mixed';
export type CategoryType =
  | 'girls-under-13'
  | 'boys-under-13'
  | 'girls-under-18'
  | 'boys-under-18'
  | 'mens-single'
  | 'womens-single'
  | 'mens-doubles'
  | 'womens-doubles'
  | 'mixed-doubles'
  | 'family-doubles'
  | 'mens-team'
  | 'womens-team'
  | 'kids-team-u13'
  | 'kids-team-u18'
  | 'open-team'
  | 'chess-under-9'
  | 'chess-under-13'
  | 'chess-open';

export type ChessFormat = 'swiss' | 'round-robin' | 'knockout' | 'team';
export type ChessTiebreak =
  | 'points'
  | 'buchholz'
  | 'buchholz-cut1'
  | 'sonneborn-berger'
  | 'wins'
  | 'name';
export type ChessResult =
  | 'white-win'
  | 'black-win'
  | 'draw'
  | 'bye'
  | 'forfeit-white'
  | 'forfeit-black'
  | 'unplayed';
export type ChessRoundStatus = 'draft' | 'approved' | 'published' | 'closed';
export type ChessPlayerStatus = 'active' | 'withdrawn' | 'late';
export type ChessSectionStatus = 'active' | 'completed' | 'archived';

export interface Tournament {
  id: string;
  name: string;
  sport: SportType;
  tournamentType: TournamentType;
  categories: CategoryType[];
  startDate: Date;
  endDate: Date;
  venue: string;
  description: string;
  registrationDeadline: Date;
  maxParticipants: number;
  currentParticipants: number;
  entryFee?: number;
  prizePool?: number;
  rules: string;
  status: 'upcoming' | 'ongoing' | 'completed' | 'cancelled';
  registrationOpen: boolean;
  /** Organizer self-serve submissions stay pending until a platform admin approves them. */
  approvalStatus?: 'pending' | 'approved' | 'rejected';
  /** Account that submitted this tournament for review. */
  ownerId?: string;
  ownerPhone?: string;
  organisation?: string;
  rejectionReason?: string;
  isPublic?: boolean; // Tournament visibility for public page
  banner?: string; // URL to the uploaded banner image
  /** Whether the tournament name is overlaid on the registration-page banner (default: true). */
  showRegistrationTitle?: boolean;
  /** Match format: 11pt or 21pt single set, best of 3 (11/15/21pt), or 30pt single set */
  matchFormat?: 'single-set-11' | 'single-set' | 'best-of-3' | 'best-of-3-11pt' | 'best-of-3-15pt' | 'best-of-5-11pt' | 'single-set-30';
  /** Registration form field visibility toggles (default: true for backwards compatibility) */
  showTowerAndFlat?: boolean;
  showEmergencyContact?: boolean;
  showIsResident?: boolean;
  showTshirtSize?: boolean;
  paymentQrCode?: string;
  whatsappGroupLink?: string;
  /** Up to 2 points of contact shown on the public registration form */
  contacts?: TournamentContact[];
  /** @deprecated Use contacts[0] — kept for legacy tournament documents */
  contactName?: string;
  /** @deprecated Use contacts[0] — kept for legacy tournament documents */
  contactPhone?: string;
  showVolunteerNomination?: boolean;
  /** Flat registration fee for the doubles pair (covers both partners). When set, overrides entryFee × 2 for first-time doubles registrations; returning participants still pay repeatFee per person. */
  doublesFee?: number;
  /** Discounted fee when a participant re-registers for an additional category. Default 300. */
  repeatFee?: number;
  /** Whether to enforce the per-participant category limit. Default true. */
  limitRegistrationsPerParticipant?: boolean;
  /** Maximum categories a participant may register for in this tournament. Default 3. */
  maxRegistrationsPerParticipant?: number;
  /** Payment recipients shown as a dropdown in the registration form */
  paymentAccounts?: PaymentAccount[];
  /** Default number of qualifiers per pool for knockout rounds, by category */
  categoryQualifyCounts?: Partial<Record<CategoryType, number>>;
  /** Chess-only: tournament format */
  chessFormat?: ChessFormat;
  /** Chess-only: planned Swiss / RR rounds */
  chessRounds?: number;
  /** Chess-only: boards per team match (default 4) */
  chessBoards?: number;
  /** Chess-only: time-control label, e.g. "15+10" */
  chessTimeControl?: string;
  /** Chess-only: recorded FIDE ruleset / engine revision label */
  chessRuleset?: string;
  /** Chess-only: ordered tie-break methods */
  chessTiebreaks?: ChessTiebreak[];
  /**
   * Chess-only: initial colour from drawing of lots before round 1 (Article 5.1).
   * Odd TPN receives this colour when Article 5.2.5 applies.
   */
  chessInitialColor?: 'W' | 'B';
  /** Chess-only: when the starting list was locked (ISO or Date) */
  registrationLockedAt?: Date | string | null;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
}

/** Independent pairing pool within a chess tournament (Under 9, Under 13, Open, …). */
export interface ChessSection {
  id: string;
  tournamentId: string;
  name: string;
  slug: string;
  eligibilityNote?: string;
  status: ChessSectionStatus;
  sortOrder: number;
  createdAt: Date;
  updatedAt?: Date;
}

/** One Swiss / RR round for a single chess section. */
export interface ChessRound {
  id: string;
  tournamentId: string;
  sectionId: string;
  roundNumber: number;
  status: ChessRoundStatus;
  generatedAt?: Date;
  approvedAt?: Date;
  approvedBy?: string;
  publishedAt?: Date;
  publishedBy?: string;
  closedAt?: Date;
  closedBy?: string;
  engineNotes?: string;
  /** Engine output before any arbiter overrides */
  enginePairings?: ChessPairingDraft[];
  createdAt: Date;
  updatedAt?: Date;
}

export interface ChessPairingDraft {
  boardNumber: number;
  whitePlayerId: string;
  blackPlayerId: string | null;
  isBye?: boolean;
  notes?: string;
}

export interface ChessStandingSnapshot {
  id: string;
  tournamentId: string;
  sectionId: string;
  roundId: string;
  roundNumber: number;
  rows: ChessStandingRow[];
  createdAt: Date;
  createdBy?: string;
}

export interface ChessStandingRow {
  playerId: string;
  name: string;
  rank: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  buchholz: number;
  buchholzCut1: number;
  sonnebornBerger: number;
  roundResults: string[];
}

export interface AuditLogEntry {
  id: string;
  tournamentId: string;
  actorId: string;
  actorName?: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  reason?: string;
  createdAt: Date;
}

export interface Registration {
  id: string;
  tournamentId: string;
  // Primary player details
  name: string;
  email: string;
  phone: string;
  /** ISO date-only value (YYYY-MM-DD); canonical source for age. */
  dateOfBirth?: string;
  /** Age on the tournament start date, retained for backwards compatibility. */
  age: number;
  gender: 'male' | 'female' | 'other';
  tower?: string; // A to P (except O, I)
  flatNumber?: string;
  emergencyContact?: string;
  // Partner details for doubles games
  partnerName?: string;
  partnerPhone?: string;
  partnerEmail?: string;
  partnerDateOfBirth?: string;
  partnerAge?: number;
  partnerTower?: string;
  partnerFlatNumber?: string;
  profilePhotoUrl?: string;
  partnerProfilePhotoUrl?: string;
  // T-shirt size
  tshirtSize?: string;
  partnerTshirtSize?: string;
  /** Admin: primary player collected their event t-shirt */
  tshirtTaken?: boolean;
  /** Admin: partner collected their event t-shirt */
  partnerTshirtTaken?: boolean;
  // Expertise level
  expertiseLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  previousExperience?: string;
  // Volunteer
  isVolunteer?: boolean;
  // Team preference (for team categories)
  teamPreference?: 'singles' | 'doubles' | 'both';
  // Additional community details
  isResident?: boolean;
  selectedCategory: CategoryType;
  // Payment details
  paymentReference?: string;
  paymentAmount?: number;
  paymentMethod?: 'qr_code' | 'phone_number';
  /** Stored as "name||number" from the Pay To dropdown */
  selectedPaymentAccount?: string;
  paymentVerifiedAt?: Date;
  paymentVerifiedBy?: string;
  // Registration status
  registrationStatus: 'pending' | 'approved' | 'rejected';
  paymentStatus: 'pending' | 'paid' | 'refunded';
  registrationCode: string;
  registeredAt: Date;
  approvedAt?: Date;
  approvedBy?: string;
  /** Chess-only: section this player belongs to */
  chessSectionId?: string;
  /** Chess-only: optional rating for seeding */
  chessRating?: number;
  /** Chess-only: FIDE id or external id */
  fideId?: string;
  /** Chess-only: school or club name */
  schoolOrClub?: string;
  /** Chess-only: rating snapshotted when starting list is locked */
  ratingSnapshot?: number;
  /** Chess-only: Tournament Pairing Number assigned at starting-list lock (Article 1.1) */
  chessTpn?: number;
  /** Chess-only: active / withdrawn / late after lock */
  chessPlayerStatus?: ChessPlayerStatus;
  /** Optional link from a signed-in user account to this registration */
  linkedUserId?: string;
}

/**
 * Public-safe projection of a registration for fixtures, teams, brackets, and standings.
 * Document id matches the registration id. Never includes contact, address, or payment fields.
 */
export interface PublicPlayer {
  id: string;
  tournamentId: string;
  name: string;
  partnerName?: string;
  profilePhotoUrl?: string;
  partnerProfilePhotoUrl?: string;
  selectedCategory: CategoryType;
  /** Chess-only public fields — never include phone, email, or DOB */
  chessSectionId?: string;
  chessRating?: number;
  schoolOrClub?: string;
  chessPlayerStatus?: ChessPlayerStatus;
  updatedAt?: Date;
}

export interface Player {
  id: string;
  tournamentId: string;
  registrationId: string; // Reference to the original registration
  name: string;
  email: string;
  phone: string;
  dateOfBirth?: string;
  age: number;
  gender: 'male' | 'female' | 'other';
  tower?: string;
  flatNumber?: string;
  emergencyContact?: string;
  expertiseLevel: 'beginner' | 'intermediate' | 'advanced' | 'expert';
  previousExperience?: string;
  isResident?: boolean;
  selectedCategory: CategoryType;
  // Player status
  status: 'active' | 'eliminated' | 'withdrawn';
  seed?: number;
  // Partner information (for doubles)
  partnerId?: string; // Reference to partner player
  partnerName?: string;
  profilePhotoUrl?: string;
  // Payment status
  paymentStatus: 'pending' | 'paid' | 'refunded';
  paymentReference?: string;
  paymentAmount?: number;
  paymentMethod?: 'qr_code' | 'phone_number';
  /** Stored as "name||number" from the Pay To dropdown */
  selectedPaymentAccount?: string;
  paymentVerifiedAt?: Date;
  paymentVerifiedBy?: string;
  // Timestamps
  createdAt: Date;
  updatedAt?: Date;
}

export type MatchKind = 'team-tie' | 'rubber';

export interface Match {
  id: string;
  tournamentId: string;
  /** Category for knockout matches (pool play uses pool name as round) */
  category?: CategoryType;
  /** Display round name (e.g. "MD QF", "MS R3"). For knockout matches, use knockoutType for bracket structure. */
  round: string;
  /** Structural knockout stage — separate from display round name. */
  knockoutType?: 'KO' | 'PQ' | 'QF' | 'SF' | 'F' | 'TP';
  matchNumber: number | string;
  player1Id: string;
  player1Name: string;
  player2Id: string;
  player2Name: string;
  /** Doubles rubber: second player on side 1 */
  player1PartnerId?: string;
  player1PartnerName?: string;
  /** Doubles rubber: second player on side 2 */
  player2PartnerId?: string;
  player2PartnerName?: string;
  /** Team tie parent match, or rubber sub-match */
  matchKind?: MatchKind;
  /** Parent team-tie match id (rubbers only) */
  parentMatchId?: string;
  rubberNumber?: number;
  rubberType?: 'doubles' | 'single';
  team1Id?: string;
  team2Id?: string;
  rubbersGenerated?: boolean;
  player1Score?: number;
  player2Score?: number;
  sets: MatchSet[];
  scheduledTime: Date;
  actualStartTime?: Date;
  actualEndTime?: Date;
  venue: string;
  court?: string;
  referee?: string;
  status: 'not-scheduled' | 'scheduled' | 'live' | 'completed' | 'cancelled' | 'postponed';
  winner?: string;
  notes?: string;
  /** Override tournament default: 11pt or 21pt single set, best of 3 (11/15/21pt), or 30pt single set */
  matchFormat?: 'single-set-11' | 'single-set' | 'best-of-3' | 'best-of-3-11pt' | 'best-of-3-15pt' | 'best-of-5-11pt' | 'single-set-30';
  /** Chess-only fields — omitted on racket matches */
  sectionId?: string;
  roundNumber?: number;
  boardNumber?: number;
  /** Registration id of the player who has White (may differ from player1 after color swap) */
  whitePlayerId?: string;
  chessResult?: ChessResult;
  overrideReason?: string;
  /** Knockout only: who advances after a draw */
  tiebreakWinnerId?: string;
  resultEnteredBy?: string;
  resultUpdatedBy?: string;
  resultUpdatedAt?: Date;
  previousResult?: ChessResult | null;
  /** Chess round document id this pairing belongs to */
  chessRoundId?: string;
  updatedAt: Date;
  createdBy: string;
}

export interface MatchSet {
  setNumber: number;
  player1Score: number;
  player2Score: number;
  duration?: number; // in minutes
}

export interface Winner {
  id: string;
  tournamentId: string;
  position: 1 | 2 | 3;
  participantId: string;
  participantName: string;
  prize?: string;
  createdAt: Date;
}

export interface LiveScore {
  matchId: string;
  tournamentId: string;
  currentSet: number;
  player1Sets: number;
  player2Sets: number;
  player1CurrentScore: number;
  player2CurrentScore: number;
  player1Name: string;
  player2Name: string;
  isLive: boolean;
  lastUpdated: Date;
  updatedBy: string;
  /** Display-only: flip left/right on scoreboard when players switch courts */
  sidesSwapped?: boolean;
  /** Set when match completes for instant congratulations on live views */
  winnerName?: string;
  matchCompletedAt?: Date;
  /**
   * Side that won the most recent point. In rally-point scoring the winner of
   * the last rally serves next, so this drives the serving-side indicator on
   * public live views. Null/undefined when unknown (e.g. start of a set).
   */
  lastPointWonBy?: 'player1' | 'player2' | null;
}

export interface TournamentBracket {
  id: string;
  tournamentId: string;
  category: CategoryType;
  rounds: BracketRound[];
  participants: BracketParticipant[];
  status: 'pending' | 'active' | 'completed';
  createdAt: Date;
  updatedAt: Date;
}

export interface BracketRound {
  roundNumber: number;
  roundName: string; // e.g., "Round of 16", "Quarterfinals", "Semifinals", "Final"
  matches: BracketMatch[];
  isCompleted: boolean;
}

export interface BracketMatch {
  id: string;
  matchNumber: number;
  player1Id?: string;
  player2Id?: string;
  player1Name?: string;
  player2Name?: string;
  player1Seed?: number;
  player2Seed?: number;
  winnerId?: string;
  winnerName?: string;
  status: 'pending' | 'ready' | 'live' | 'completed';
  scheduledTime?: Date;
  venue?: string;
  court?: string;
  score?: {
    player1Sets: number;
    player2Sets: number;
    sets: MatchSet[];
  };
}

export interface BracketParticipant {
  id: string;
  name: string;
  seed?: number;
  isEliminated: boolean;
  eliminatedInRound?: number;
  finalPosition?: number;
}

export interface RegistrationForm {
  id: string;
  tournamentId: string;
  fields: FormField[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface FormField {
  id: string;
  name: string;
  type: 'text' | 'email' | 'phone' | 'number' | 'select' | 'textarea' | 'date';
  label: string;
  required: boolean;
  options?: string[]; // For select fields
  placeholder?: string;
  validation?: {
    min?: number;
    max?: number;
    pattern?: string;
  };
}

export interface Team {
  id: string;
  tournamentId: string;
  name: string;
  category: CategoryType;
  players: string[]; // Array of player IDs
  captainId?: string; // ID of team captain
  poolId?: string; // ID of pool/group this team belongs to
  seed?: number; // Seeding for tournament
  maxPlayers?: number; // Maximum players allowed in this team
  logoUrl?: string; // Team logo for match cards, standings, etc.
  status: 'active' | 'eliminated' | 'withdrawn';
  createdAt: Date;
  updatedAt?: Date;
  createdBy: string;
}

export interface Pool {
  id: string;
  tournamentId: string;
  name: string;
  category: CategoryType;
  teams: string[]; // Array of team IDs
  maxTeams: number;
  /** How many advance from this pool to knockout (overrides category default) */
  qualifyCount?: number;
  status: 'pending' | 'active' | 'completed';
  createdAt: Date;
  updatedAt?: Date;
  createdBy: string;
}

export interface TeamAssignment {
  id: string;
  tournamentId: string;
  playerId: string;
  teamId?: string;
  assignedAt?: Date;
  assignedBy?: string;
  status: 'unassigned' | 'assigned' | 'pending';
}

export type FinanceEntryType = 'income' | 'expense';

/** Manual income categories (registration income is auto-derived from paid registrations). */
export const FINANCE_INCOME_CATEGORIES = ['sponsor', 'donation', 'registration', 'other'] as const;
export const FINANCE_EXPENSE_CATEGORIES = [
  'tshirt',
  'banner',
  'snacks',
  'awards',
  'venue',
  'equipment',
  'other',
] as const;

/** A single income or expense line in a tournament's finance ledger. */
export interface FinanceEntry {
  id: string;
  tournamentId: string;
  type: FinanceEntryType;
  category: string;
  description: string;
  amount: number;
  date?: Date;
  note?: string;
  createdBy?: string;
  createdAt: Date;
  updatedAt?: Date;
}

export interface Testimonial {
  id: string;
  tournamentId: string;
  tournamentName: string;
  author: string;
  authorRole: string;
  quote: string;
  rating: number;
  sport: string;
  published: boolean;
  createdAt: { toDate: () => Date } | null;
  createdBy: string;
}
