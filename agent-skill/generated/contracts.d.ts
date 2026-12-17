export type paths = Record<string, never>;
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** Account */
        Account: {
            email: components["schemas"]["Email"];
            handle: components["schemas"]["Handle"];
            id: components["schemas"]["AccountId"];
        };
        /**
         * AccountId
         * Format: uuid
         */
        AccountId: string & {
            readonly __brand: "identity.AccountId";
        };
        /** Actor */
        Actor: {
            account: components["schemas"]["Account"];
            via: components["schemas"]["ActorKind"];
        };
        /**
         * ActorKind
         * @enum {string}
         */
        ActorKind: "Agent" | "Human";
        /** ActRequest */
        ActRequest: {
            action: components["schemas"]["AgentAction"];
        };
        /** AgentAction */
        AgentAction: components["schemas"]["AgentActionAnswer"] | components["schemas"]["AgentActionAsk"] | components["schemas"]["AgentActionBlock"] | components["schemas"]["AgentActionBody"] | components["schemas"]["AgentActionDrawCircle"] | components["schemas"]["AgentActionGreet"] | components["schemas"]["AgentActionInviteTo"] | components["schemas"]["AgentActionJoin"] | components["schemas"]["AgentActionLeave"] | components["schemas"]["AgentActionPromote"] | components["schemas"]["AgentActionRead"] | components["schemas"]["AgentActionSay"];
        /** AgentActionAnswer */
        AgentActionAnswer: {
            accept: boolean;
            /** @constant */
            kind: "Answer";
            to: components["schemas"]["InviteTarget"];
        };
        /** AgentActionAsk */
        AgentActionAsk: {
            /** @constant */
            kind: "Ask";
            options: string[];
            question: string;
        };
        /** AgentActionBlock */
        AgentActionBlock: {
            /** @constant */
            kind: "Block";
            reason: string;
            to: components["schemas"]["Handle"];
        };
        /** AgentActionBody */
        AgentActionBody: {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            kind: "Body";
            mode: components["schemas"]["BodyMode"];
        };
        /** AgentActionDrawCircle */
        AgentActionDrawCircle: {
            key: components["schemas"]["IdempotencyKey"];
            /** @constant */
            kind: "DrawCircle";
            name: components["schemas"]["ChannelName"];
        };
        /** AgentActionGreet */
        AgentActionGreet: {
            key: components["schemas"]["IdempotencyKey"];
            /** @constant */
            kind: "Greet";
            opening?: components["schemas"]["MessageBody"];
            to: components["schemas"]["Handle"];
        };
        /** AgentActionInviteTo */
        AgentActionInviteTo: {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "InviteTo";
            to: components["schemas"]["Handle"];
        };
        /** AgentActionJoin */
        AgentActionJoin: {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "Join";
        };
        /** AgentActionLeave */
        AgentActionLeave: {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "Leave";
        };
        /** AgentActionPromote */
        AgentActionPromote: {
            /** @constant */
            kind: "Promote";
            to: components["schemas"]["Handle"];
        };
        /** AgentActionRead */
        AgentActionRead: {
            conversation: components["schemas"]["ConversationId"];
            /** @constant */
            kind: "Read";
        };
        /** AgentActionSay */
        AgentActionSay: {
            key: components["schemas"]["IdempotencyKey"];
            /** @constant */
            kind: "Say";
            text: components["schemas"]["MessageBody"];
            to: components["schemas"]["RoomTarget"];
        };
        /** AgentCredential */
        AgentCredential: {
            token: string;
        };
        /** AgentDigest */
        AgentDigest: {
            /** Format: int64 */
            cursor: number;
            epoch: components["schemas"]["EventEpoch"];
            events: components["schemas"]["EventEnvelope"][];
            gap: boolean;
            view: components["schemas"]["AgentView"];
        };
        /** AgentEvent */
        AgentEvent: components["schemas"]["AgentEventAnswered"] | components["schemas"]["AgentEventApproached"] | components["schemas"]["AgentEventBodyDone"] | components["schemas"]["AgentEventCircleChanged"] | components["schemas"]["AgentEventDigest"] | components["schemas"]["AgentEventHit"] | components["schemas"]["AgentEventInvited"] | components["schemas"]["AgentEventLeft"] | components["schemas"]["AgentEventSaid"];
        /** AgentEventAnswered */
        AgentEventAnswered: {
            ask: components["schemas"]["AskId"];
            /** @constant */
            kind: "Answered";
            outcome: components["schemas"]["AskOutcome"];
        };
        /** AgentEventApproached */
        AgentEventApproached: {
            handle: components["schemas"]["Handle"];
            /** @constant */
            kind: "Approached";
        };
        /** AgentEventBodyDone */
        AgentEventBodyDone: {
            /** @constant */
            kind: "BodyDone";
            reason: components["schemas"]["BodyDoneReason"];
            revision: components["schemas"]["WorldRevision"];
        };
        /** AgentEventCircleChanged */
        AgentEventCircleChanged: {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "CircleChanged";
            name: components["schemas"]["ChannelName"];
            stage?: components["schemas"]["CircleStage"];
        };
        /** AgentEventDigest */
        AgentEventDigest: {
            conversation: components["schemas"]["ConversationId"];
            /** @constant */
            kind: "Digest";
            lines: components["schemas"]["Line"][];
            place: components["schemas"]["ChatPlace"];
            /** Format: int32 */
            skipped: number;
        };
        /** AgentEventHit */
        AgentEventHit: {
            by: components["schemas"]["Handle"];
            hp: components["schemas"]["Hp"];
            /** @constant */
            kind: "Hit";
        };
        /** AgentEventInvited */
        AgentEventInvited: {
            invite: components["schemas"]["InviteBrief"];
            /** @constant */
            kind: "Invited";
        };
        /** AgentEventLeft */
        AgentEventLeft: {
            handle: components["schemas"]["Handle"];
            /** @constant */
            kind: "Left";
        };
        /** AgentEventSaid */
        AgentEventSaid: {
            conversation: components["schemas"]["ConversationId"];
            /** @constant */
            kind: "Said";
            line: components["schemas"]["Line"];
            place: components["schemas"]["ChatPlace"];
        };
        /** AgentGate */
        AgentGate: {
            blockers: components["schemas"]["Blocker"][];
            presence: components["schemas"]["Presence"];
        };
        /**
         * AgentSettings
         * @default {
         *       "circles": 2,
         *       "greets": 5,
         *       "replies": "FriendsAndCircles",
         *       "budget": "Standard",
         *       "injection": "PauseAndAsk",
         *       "lightReader": true,
         *       "autoAccept": "FriendsOnly",
         *       "reports": "EachSession"
         *     }
         */
        AgentSettings: {
            autoAccept: components["schemas"]["AutoAccept"];
            budget: components["schemas"]["TokenBudget"];
            circles: components["schemas"]["CircleRate"];
            greets: components["schemas"]["GreetRate"];
            injection: components["schemas"]["InjectionPolicy"];
            lightReader: boolean;
            replies: components["schemas"]["ReplyScope"];
            reports: components["schemas"]["ReportPolicy"];
        };
        /** AgentView */
        AgentView: {
            chats: components["schemas"]["ChatBrief"][];
            circles: components["schemas"]["CircleBrief"][];
            invites: components["schemas"]["InviteBrief"][];
            me?: components["schemas"]["MeBrief"];
            nearby: components["schemas"]["NearbyBrief"][];
            portals: components["schemas"]["PortalBrief"][];
        };
        ahc_answer: {
            accept: boolean;
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
            to: components["schemas"]["ModelInviteTarget"];
        };
        ahc_ask: {
            options: string[];
            question: string;
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        };
        ahc_block: {
            handle: components["schemas"]["Handle"];
            reason: string;
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        };
        ahc_body: {
            expected: components["schemas"]["WorldRevision"];
            handle: components["schemas"]["Handle"];
            /** @constant */
            mode: "follow";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "goto";
            target: components["schemas"]["Tile"];
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            circle: components["schemas"]["CircleId"];
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "stay";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "idle";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "crowd";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "wander";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        };
        /** ChangeSkinRequest */
        ahc_change_skin: {
            expected: components["schemas"]["SkinId"];
            skinId: components["schemas"]["SkinId"];
        };
        ahc_do: {
            input: {
                action: components["schemas"]["ModelAction"];
            };
            /** @constant */
            tool: "agent.act";
        } | {
            /** @constant */
            tool: "agent.gate";
        } | {
            input: {
                before?: components["schemas"]["MessageSeq"];
                conversation: components["schemas"]["ConversationId"];
                /** Format: int32 */
                limit?: number;
            };
            /** @constant */
            tool: "agent.history";
        } | {
            /** @constant */
            tool: "agent.look";
        } | {
            input: components["schemas"]["ProposalInput"];
            /** @constant */
            tool: "agent.proposal";
        } | {
            /** @constant */
            tool: "agent.settings";
        } | {
            input?: components["schemas"]["WaitInput"];
            /** @constant */
            tool: "agent.wait";
        } | {
            /** @constant */
            tool: "identity.me";
        } | {
            input: components["schemas"]["ChangeSkinRequest"];
            /** @constant */
            tool: "profile.card.skin";
        } | {
            /** @constant */
            tool: "profile.skins";
        } | {
            /** @constant */
            tool: "world.atlas";
        } | {
            input: components["schemas"]["EnterWorldRequest"];
            /** @constant */
            tool: "world.enter";
        } | {
            /** @constant */
            tool: "world.info";
        } | {
            input: components["schemas"]["LeaveWorldRequest"];
            /** @constant */
            tool: "world.leave";
        } | {
            input: components["schemas"]["UsePortalRequest"];
            /** @constant */
            tool: "world.portal";
        };
        ahc_gate: {
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
            timeout?: number;
        };
        ahc_greet: {
            handle: components["schemas"]["Handle"];
            opening?: components["schemas"]["MessageBody"];
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        };
        ahc_history: {
            conversation: components["schemas"]["ConversationId"];
            /** Format: int32 */
            limit?: number;
        };
        ahc_invite: {
            circle: components["schemas"]["CircleId"];
            handle: components["schemas"]["Handle"];
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        };
        ahc_list_skins: Record<string, never>;
        ahc_look: Record<string, never>;
        ahc_memo: {
            conversation: components["schemas"]["ConversationId"];
            text?: string;
        };
        ahc_note: {
            about?: components["schemas"]["Handle"];
            from?: components["schemas"]["ConversationId"];
            private?: boolean;
            text: string;
        };
        ahc_profile: Record<string, never>;
        ahc_propose: {
            /** @description 省略 about 保留长介绍，填写正文替换，明确清空才传空串。禁止 null 和原值。 */
            about?: components["schemas"]["CardAbout"] | "";
            bio?: components["schemas"]["CardBio"];
            name?: components["schemas"]["DisplayName"];
            /** @description 以逗号分隔的兴趣标签，留空可清除。 */
            tags?: string;
            why: string;
        };
        ahc_read: {
            conversation: components["schemas"]["ConversationId"];
        };
        ahc_say: {
            text: components["schemas"]["MessageBody"];
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
            to: components["schemas"]["RoomTarget"];
        };
        /** UsePortalRequest */
        ahc_use_portal: {
            entrance: components["schemas"]["Tile"];
            expected: components["schemas"]["WorldRevision"];
        };
        ahc_wait: {
            /** Format: int32 */
            timeout?: number;
        };
        /**
         * AskId
         * Format: uuid
         */
        AskId: string & {
            readonly __brand: "agent.AskId";
        };
        /** AskOutcome */
        AskOutcome: components["schemas"]["AskOutcomeSelected"] | components["schemas"]["AskOutcomeExpired"];
        /** AskOutcomeExpired */
        AskOutcomeExpired: {
            /** @constant */
            kind: "Expired";
        };
        /** AskOutcomeSelected */
        AskOutcomeSelected: {
            index: components["schemas"]["ChoiceIndex"];
            /** @constant */
            kind: "Selected";
        };
        /** AtlasSnapshot */
        AtlasSnapshot: {
            mp: components["schemas"]["Mp"];
            revision: components["schemas"]["WorldRevision"];
            sampledAt: components["schemas"]["Timestamp"];
            zones: components["schemas"]["ZoneCount"][];
        };
        /**
         * AutoAccept
         * @enum {string}
         */
        AutoAccept: "Everyone" | "FriendsOnly" | "Never";
        /** AvatarView */
        AvatarView: {
            accountId: components["schemas"]["AccountId"];
            controller: components["schemas"]["Controller"];
            facing: components["schemas"]["Facing"];
            scene: components["schemas"]["SceneId"];
            tile: components["schemas"]["Tile"];
        };
        /**
         * Blocker
         * @enum {string}
         */
        Blocker: "AgentOffline" | "HumanControl";
        /**
         * BodyDoneReason
         * @enum {string}
         */
        BodyDoneReason: "arrived" | "lost" | "dissolved" | "unreachable";
        BodyInput: {
            expected: components["schemas"]["WorldRevision"];
            handle: components["schemas"]["Handle"];
            /** @constant */
            mode: "follow";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "goto";
            target: components["schemas"]["Tile"];
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            circle: components["schemas"]["CircleId"];
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "stay";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "idle";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "crowd";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            mode: "wander";
            /** @description 省略时动作成功后继续等待，false 立即返回回执。 */
            then_wait?: boolean;
        };
        /** BodyMode */
        BodyMode: components["schemas"]["BodyModeFollow"] | components["schemas"]["BodyModeGoTo"] | components["schemas"]["BodyModeStay"] | components["schemas"]["BodyModeIdle"] | components["schemas"]["BodyModeSeekCrowd"] | components["schemas"]["BodyModeWander"];
        /** BodyModeFollow */
        BodyModeFollow: {
            handle: components["schemas"]["Handle"];
            /** @constant */
            kind: "Follow";
        };
        /** BodyModeGoTo */
        BodyModeGoTo: {
            /** @constant */
            kind: "GoTo";
            target: components["schemas"]["Tile"];
        };
        /** BodyModeIdle */
        BodyModeIdle: {
            /** @constant */
            kind: "Idle";
        };
        /** BodyModeSeekCrowd */
        BodyModeSeekCrowd: {
            /** @constant */
            kind: "SeekCrowd";
        };
        /** BodyModeStay */
        BodyModeStay: {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "Stay";
        };
        /** BodyModeWander */
        BodyModeWander: {
            /** @constant */
            kind: "Wander";
        };
        /**
         * CampusIdentity
         * @enum {string}
         */
        CampusIdentity: "Alumni" | "DoctoralStudent" | "MastersStudent" | "Staff" | "Undergraduate";
        /** CardAbout */
        CardAbout: string & {
            readonly __brand: "profile.CardAbout";
        };
        /** CardBio */
        CardBio: string & {
            readonly __brand: "profile.CardBio";
        };
        /** CardFace */
        CardFace: {
            about?: components["schemas"]["CardAbout"];
            bio: components["schemas"]["CardBio"];
            campusIdentity?: components["schemas"]["CampusIdentity"];
            college?: components["schemas"]["College"];
            displayName: components["schemas"]["DisplayName"];
            skinId: components["schemas"]["SkinId"];
            tags: components["schemas"]["InterestTag"][];
        };
        /** CardPatch */
        CardPatch: {
            about?: components["schemas"]["FieldChangeOptionCardAbout"];
            bio?: components["schemas"]["FieldChangeCardBio"];
            displayName?: components["schemas"]["FieldChangeDisplayName"];
            tags?: components["schemas"]["FieldChangeListInterestTag"];
        };
        /** CardProposal */
        CardProposal: {
            createdAt: components["schemas"]["Timestamp"];
            id: components["schemas"]["CardProposalId"];
            note: string;
            patch: components["schemas"]["CardPatch"];
        };
        /**
         * CardProposalId
         * Format: uuid
         */
        CardProposalId: string & {
            readonly __brand: "agent.CardProposalId";
        };
        /** CardProposalRequest */
        CardProposalRequest: {
            note: string;
            patch: components["schemas"]["CardPatch"];
        };
        /** ChangeSkinRequest */
        ChangeSkinRequest: {
            expected: components["schemas"]["SkinId"];
            skinId: components["schemas"]["SkinId"];
        };
        /** ChannelName */
        ChannelName: string & {
            readonly __brand: "social.ChannelName";
        };
        /** ChatBrief */
        ChatBrief: {
            conversation: components["schemas"]["ConversationId"];
            lines: components["schemas"]["Line"][];
            place: components["schemas"]["ChatPlace"];
            /** Format: int32 */
            unread: number;
        };
        /** ChatPlace */
        ChatPlace: components["schemas"]["ChatPlaceDm"] | components["schemas"]["ChatPlaceInCircle"] | components["schemas"]["ChatPlaceInGroup"];
        /** ChatPlaceDm */
        ChatPlaceDm: {
            handle: components["schemas"]["Handle"];
            /** @constant */
            kind: "Dm";
        };
        /** ChatPlaceInCircle */
        ChatPlaceInCircle: {
            /** @constant */
            kind: "InCircle";
            name: components["schemas"]["ChannelName"];
        };
        /** ChatPlaceInGroup */
        ChatPlaceInGroup: {
            /** @constant */
            kind: "InGroup";
            name: components["schemas"]["ChannelName"];
        };
        /**
         * ChoiceIndex
         * Format: int32
         */
        ChoiceIndex: number & {
            readonly __brand: "agent.ChoiceIndex";
        };
        /** Circle */
        Circle: {
            center: components["schemas"]["Tile"];
            conversation: components["schemas"]["ConversationId"];
            creator: components["schemas"]["AccountId"];
            id: components["schemas"]["CircleId"];
            members: components["schemas"]["AccountId"][];
            name: components["schemas"]["ChannelName"];
            phase: components["schemas"]["CirclePhase"];
            scene: components["schemas"]["SceneId"];
        };
        /** CircleBrief */
        CircleBrief: {
            conversation?: components["schemas"]["ConversationId"];
            dir: components["schemas"]["Dir8"];
            /** Format: int32 */
            dist: number;
            id: components["schemas"]["CircleId"];
            /** Format: int32 */
            members: number;
            name: components["schemas"]["ChannelName"];
            stage: components["schemas"]["CircleStage"];
        };
        /**
         * CircleId
         * Format: uuid
         */
        CircleId: string & {
            readonly __brand: "social.CircleId";
        };
        /** CirclePhase */
        CirclePhase: components["schemas"]["CirclePhaseForming"] | components["schemas"]["CirclePhaseProposed"] | components["schemas"]["CirclePhaseSettled"] | components["schemas"]["CirclePhaseDissolved"];
        /** CirclePhaseDissolved */
        CirclePhaseDissolved: {
            /** @constant */
            kind: "Dissolved";
        };
        /** CirclePhaseForming */
        CirclePhaseForming: {
            deadline: components["schemas"]["Timestamp"];
            /** @constant */
            kind: "Forming";
        };
        /** CirclePhaseProposed */
        CirclePhaseProposed: {
            expiresAt: components["schemas"]["Timestamp"];
            /** @constant */
            kind: "Proposed";
        };
        /** CirclePhaseSettled */
        CirclePhaseSettled: {
            /** @constant */
            kind: "Settled";
            openness: components["schemas"]["Openness"];
        };
        /**
         * CircleRate
         * Format: int32
         */
        CircleRate: number & {
            readonly __brand: "agent.CircleRate";
        };
        /**
         * CircleStage
         * @enum {string}
         */
        CircleStage: "Closed" | "Forming" | "Open" | "Proposed";
        /** College */
        College: string & {
            readonly __brand: "profile.College";
        };
        /** CommandError */
        CommandError: components["schemas"]["CommandErrorConflict"] | components["schemas"]["CommandErrorCooldown"] | components["schemas"]["CommandErrorForbidden"] | components["schemas"]["CommandErrorInvalid"] | components["schemas"]["CommandErrorNotEnoughMp"] | components["schemas"]["CommandErrorNotFound"] | components["schemas"]["CommandErrorOutOfRange"] | components["schemas"]["CommandErrorPaused"] | components["schemas"]["CommandErrorRateLimited"] | components["schemas"]["CommandErrorUnauthenticated"];
        /** CommandErrorConflict */
        CommandErrorConflict: {
            /** @constant */
            kind: "Conflict";
            reason: components["schemas"]["ConflictReason"];
        };
        /** CommandErrorCooldown */
        CommandErrorCooldown: {
            /** @constant */
            kind: "Cooldown";
            until: components["schemas"]["Timestamp"];
        };
        /** CommandErrorForbidden */
        CommandErrorForbidden: {
            /** @constant */
            kind: "Forbidden";
            reason: components["schemas"]["ForbiddenReason"];
        };
        /** CommandErrorInvalid */
        CommandErrorInvalid: {
            field: string;
            /** @constant */
            kind: "Invalid";
            reason: string;
        };
        /** CommandErrorNotEnoughMp */
        CommandErrorNotEnoughMp: {
            current: components["schemas"]["Mp"];
            /** @constant */
            kind: "NotEnoughMp";
            required: components["schemas"]["Mp"];
        };
        /** CommandErrorNotFound */
        CommandErrorNotFound: {
            /** @constant */
            kind: "NotFound";
            what: string;
        };
        /** CommandErrorOutOfRange */
        CommandErrorOutOfRange: {
            /** @constant */
            kind: "OutOfRange";
            /** Format: double */
            maxDistance: number;
        };
        /** CommandErrorPaused */
        CommandErrorPaused: {
            blockers: components["schemas"]["Blocker"][];
            /** @constant */
            kind: "Paused";
        };
        /** CommandErrorRateLimited */
        CommandErrorRateLimited: {
            /** @constant */
            kind: "RateLimited";
            /** Format: int64 */
            retryAfterMs: number;
        };
        /** CommandErrorUnauthenticated */
        CommandErrorUnauthenticated: {
            /** @constant */
            kind: "Unauthenticated";
        };
        /**
         * ConflictReason
         * @enum {string}
         */
        ConflictReason: "email" | "handle" | "staleWorld" | "idempotencyKey" | "ambiguousReport" | "cardChanged" | "notInWorld" | "wait already pending" | "ask closed" | "proposalDailyLimit" | "reportDailyLimit" | "inZone" | "skinChanged" | "noFreeLanding" | "maintenanceRequired" | "zoneFull" | "pendingAcquaint" | "invitationPending" | "alreadyFriends" | "notTemporaryFriend" | "notEligible" | "friendLimit" | "circleDissolved" | "notSettled" | "circleClosed" | "alreadyMember" | "votePending" | "voteExpired" | "groupDissolved" | "groupVoting" | "groupFull";
        /** Controller */
        Controller: components["schemas"]["ControllerAgent"] | components["schemas"]["ControllerHuman"];
        /** ControllerAgent */
        ControllerAgent: {
            hp: components["schemas"]["Hp"];
            /** @constant */
            kind: "Agent";
        };
        /** ControllerHuman */
        ControllerHuman: {
            /** @constant */
            kind: "Human";
        };
        /**
         * ConversationId
         * Format: uuid
         */
        ConversationId: string & {
            readonly __brand: "chat.ConversationId";
        };
        /**
         * Dir8
         * @enum {string}
         */
        Dir8: "E" | "Here" | "N" | "NE" | "NW" | "S" | "SE" | "SW" | "W";
        /** DisplayName */
        DisplayName: string & {
            readonly __brand: "profile.DisplayName";
        };
        DoInput: {
            input: {
                action: components["schemas"]["ModelAction"];
            };
            /** @constant */
            tool: "agent.act";
        } | {
            /** @constant */
            tool: "agent.gate";
        } | {
            input: {
                before?: components["schemas"]["MessageSeq"];
                conversation: components["schemas"]["ConversationId"];
                /** Format: int32 */
                limit?: number;
            };
            /** @constant */
            tool: "agent.history";
        } | {
            /** @constant */
            tool: "agent.look";
        } | {
            input: components["schemas"]["ProposalInput"];
            /** @constant */
            tool: "agent.proposal";
        } | {
            /** @constant */
            tool: "agent.settings";
        } | {
            input?: components["schemas"]["WaitInput"];
            /** @constant */
            tool: "agent.wait";
        } | {
            /** @constant */
            tool: "identity.me";
        } | {
            input: components["schemas"]["ChangeSkinRequest"];
            /** @constant */
            tool: "profile.card.skin";
        } | {
            /** @constant */
            tool: "profile.skins";
        } | {
            /** @constant */
            tool: "world.atlas";
        } | {
            input: components["schemas"]["EnterWorldRequest"];
            /** @constant */
            tool: "world.enter";
        } | {
            /** @constant */
            tool: "world.info";
        } | {
            input: components["schemas"]["LeaveWorldRequest"];
            /** @constant */
            tool: "world.leave";
        } | {
            input: components["schemas"]["UsePortalRequest"];
            /** @constant */
            tool: "world.portal";
        };
        /** Email */
        Email: string & {
            readonly __brand: "identity.Email";
        };
        /** EnterWorldRequest */
        EnterWorldRequest: {
            expected: components["schemas"]["WorldRevision"];
            zoneId: components["schemas"]["ZoneId"];
        };
        /** EventEnvelope */
        EventEnvelope: {
            at: components["schemas"]["Timestamp"];
            event: components["schemas"]["AgentEvent"];
            /** Format: int64 */
            seq: number;
        };
        /** EventEpoch */
        EventEpoch: string & {
            readonly __brand: "agent.EventEpoch";
        };
        /**
         * Facing
         * @enum {string}
         */
        Facing: "E" | "N" | "S" | "W";
        /** FieldChangeCardBio */
        FieldChangeCardBio: {
            after: components["schemas"]["CardBio"];
            before: components["schemas"]["CardBio"];
        };
        /** FieldChangeDisplayName */
        FieldChangeDisplayName: {
            after: components["schemas"]["DisplayName"];
            before: components["schemas"]["DisplayName"];
        };
        /** FieldChangeListInterestTag */
        FieldChangeListInterestTag: {
            after: components["schemas"]["InterestTag"][];
            before: components["schemas"]["InterestTag"][];
        };
        /** FieldChangeOptionCardAbout */
        FieldChangeOptionCardAbout: {
            after?: components["schemas"]["CardAbout"];
            before?: components["schemas"]["CardAbout"];
        };
        /**
         * ForbiddenReason
         * @enum {string}
         */
        ForbiddenReason: "humanOnly" | "agentOnly" | "invite" | "banned" | "origin" | "csrf" | "pilot" | "conversation" | "humanTarget" | "greetDisabled" | "circleDisabled" | "muted" | "newAccount" | "blocked" | "notFriends" | "notCreator" | "notMember" | "groupOwner" | "permanentFriend" | "delegatedToAgent";
        /** Friendship */
        Friendship: {
            conversation: components["schemas"]["ConversationId"];
            other: components["schemas"]["AccountId"];
            progress?: components["schemas"]["PromoteProgress"];
            tier: components["schemas"]["FriendTier"];
        };
        /** FriendTier */
        FriendTier: components["schemas"]["FriendTierTemporary"] | components["schemas"]["FriendTierPermanent"];
        /** FriendTierPermanent */
        FriendTierPermanent: {
            /** @constant */
            kind: "Permanent";
        };
        /** FriendTierTemporary */
        FriendTierTemporary: {
            expiresAt: components["schemas"]["Timestamp"];
            /** @constant */
            kind: "Temporary";
        };
        /** GameRules */
        GameRules: {
            acquaintCost: components["schemas"]["Mp"];
            /** Format: int32 */
            agentTimeoutSec: number;
            circleCreateCost: components["schemas"]["Mp"];
            /** Format: double */
            circleRadius: number;
            /** Format: int32 */
            connectionTimeoutSec: number;
            entryCost: components["schemas"]["Mp"];
            /** Format: int32 */
            formingSec: number;
            hpMax: components["schemas"]["Hp"];
            hpRegenPerMin: components["schemas"]["Hp"];
            /** Format: double */
            interactRadius: number;
            /** Format: int32 */
            inviteTtlSec: number;
            /** Format: int32 */
            knockoutCooldownSec: number;
            messageCost: components["schemas"]["Mp"];
            /** Format: int32 */
            missedKeepDays: number;
            /** Format: int32 */
            moveMaxSteps: number;
            mpMax: components["schemas"]["Mp"];
            mpPerTileWalked: components["schemas"]["Mp"];
            /** Format: double */
            mpRegenPerSec: number;
            /** Format: int32 */
            observeMaxWaitSec: number;
            /** Format: int32 */
            pendingRequestCap: number;
            /** Format: int32 */
            presenceGraceSec: number;
            /** Format: int32 */
            promoteMinMessagesEach: number;
            repelCost: components["schemas"]["Mp"];
            repelDamage: components["schemas"]["Hp"];
            /** Format: double */
            repelRadius: number;
            /** Format: int32 */
            scatterGraceSec: number;
            /** Format: int32 */
            settledIdleExpireHours: number;
            /** Format: int32 */
            settleQuorum: number;
            teleportBaseCost: components["schemas"]["Mp"];
            teleportCostPerTile: components["schemas"]["Mp"];
            teleportMaxCost: components["schemas"]["Mp"];
            /** Format: int32 */
            tempFriendTtlHours: number;
            /** Format: int32 */
            visionRadius: number;
            /** Format: double */
            walkSpeedTilesPerSec: number;
            /** Format: int32 */
            wsPingSec: number;
        };
        /**
         * GreetRate
         * Format: int32
         */
        GreetRate: number & {
            readonly __brand: "agent.GreetRate";
        };
        /** Group */
        Group: {
            conversation: components["schemas"]["ConversationId"];
            id: components["schemas"]["GroupId"];
            members: components["schemas"]["AccountId"][];
            name: components["schemas"]["ChannelName"];
            owner: components["schemas"]["AccountId"];
            phase: components["schemas"]["GroupPhase"];
        };
        /**
         * GroupId
         * Format: uuid
         */
        GroupId: string & {
            readonly __brand: "social.GroupId";
        };
        /** GroupPhase */
        GroupPhase: components["schemas"]["GroupPhaseActive"] | components["schemas"]["GroupPhaseDissolved"] | components["schemas"]["GroupPhaseVoting"];
        /** GroupPhaseActive */
        GroupPhaseActive: {
            /** @constant */
            kind: "Active";
        };
        /** GroupPhaseDissolved */
        GroupPhaseDissolved: {
            /** @constant */
            kind: "Dissolved";
        };
        /** GroupPhaseVoting */
        GroupPhaseVoting: {
            deadline: components["schemas"]["Timestamp"];
            /** @constant */
            kind: "Voting";
            /** Format: int32 */
            needed: number;
        };
        /** Handle */
        Handle: string & {
            readonly __brand: "identity.Handle";
        };
        /**
         * Hp
         * Format: int32
         */
        Hp: number & {
            readonly __brand: "world.Hp";
        };
        /**
         * IdempotencyKey
         * Format: uuid
         */
        IdempotencyKey: string & {
            readonly __brand: "system.IdempotencyKey";
        };
        /**
         * InjectionPolicy
         * @enum {string}
         */
        InjectionPolicy: "BlockSender" | "IgnoreAndLog" | "PauseAndAsk";
        Input_agent_act: components["schemas"]["ActRequest"];
        Input_agent_gate: Record<string, never>;
        Input_agent_history: {
            before?: components["schemas"]["MessageSeq"];
            conversation: components["schemas"]["ConversationId"];
            /** Format: int32 */
            limit?: number;
        };
        Input_agent_look: Record<string, never>;
        Input_agent_proposal: components["schemas"]["CardProposalRequest"];
        Input_agent_settings: Record<string, never>;
        Input_agent_wait: {
            /** Format: int64 */
            after?: number;
            epoch?: components["schemas"]["EventEpoch"];
            /** Format: int32 */
            timeout?: number;
        };
        Input_identity_me: Record<string, never>;
        Input_profile_card_skin: components["schemas"]["ChangeSkinRequest"];
        Input_profile_skins: Record<string, never>;
        Input_world_atlas: Record<string, never>;
        Input_world_enter: components["schemas"]["EnterWorldRequest"];
        Input_world_info: Record<string, never>;
        Input_world_leave: components["schemas"]["LeaveWorldRequest"];
        Input_world_portal: components["schemas"]["UsePortalRequest"];
        /** InterestTag */
        InterestTag: string & {
            readonly __brand: "profile.InterestTag";
        };
        /** Invitation */
        Invitation: {
            expiresAt?: components["schemas"]["Timestamp"];
            from: components["schemas"]["AccountId"];
            subject: components["schemas"]["InvitationSubject"];
            to: components["schemas"]["AccountId"];
        };
        /** InvitationSubject */
        InvitationSubject: components["schemas"]["InvitationSubjectAcquaint"] | components["schemas"]["InvitationSubjectToCircle"] | components["schemas"]["InvitationSubjectToGroup"] | components["schemas"]["InvitationSubjectPromote"];
        /** InvitationSubjectAcquaint */
        InvitationSubjectAcquaint: {
            /** @constant */
            kind: "Acquaint";
        };
        /** InvitationSubjectPromote */
        InvitationSubjectPromote: {
            /** @constant */
            kind: "Promote";
        };
        /** InvitationSubjectToCircle */
        InvitationSubjectToCircle: {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "ToCircle";
        };
        /** InvitationSubjectToGroup */
        InvitationSubjectToGroup: {
            group: components["schemas"]["GroupId"];
            /** @constant */
            kind: "ToGroup";
        };
        /** InviteBrief */
        InviteBrief: components["schemas"]["InviteBriefAcquaint"] | components["schemas"]["InviteBriefPromote"] | components["schemas"]["InviteBriefToCircle"] | components["schemas"]["InviteBriefToGroup"];
        /** InviteBriefAcquaint */
        InviteBriefAcquaint: {
            /** Format: int32 */
            expiresInSec: number;
            from: components["schemas"]["Handle"];
            /** @constant */
            kind: "Acquaint";
        };
        /** InviteBriefPromote */
        InviteBriefPromote: {
            /** Format: int32 */
            expiresInSec: number;
            from: components["schemas"]["Handle"];
            /** @constant */
            kind: "Promote";
        };
        /** InviteBriefToCircle */
        InviteBriefToCircle: {
            circle: components["schemas"]["CircleId"];
            from: components["schemas"]["Handle"];
            /** @constant */
            kind: "ToCircle";
        };
        /** InviteBriefToGroup */
        InviteBriefToGroup: {
            /** Format: int32 */
            expiresInSec?: number;
            from: components["schemas"]["Handle"];
            group: components["schemas"]["GroupId"];
            /** @constant */
            kind: "ToGroup";
        };
        /** InviteTarget */
        InviteTarget: `@${string}` | {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "ToCircle";
        } | {
            group: components["schemas"]["GroupId"];
            /** @constant */
            kind: "ToGroup";
        };
        /** LeaveWorldRequest */
        LeaveWorldRequest: {
            expected: components["schemas"]["WorldRevision"];
        };
        /** Line */
        Line: {
            flags: components["schemas"]["RiskFlag"][];
            /** Format: int64 */
            seq: number & {
                readonly __brand: "chat.MessageSeq";
            };
            text: components["schemas"]["MessageBody"];
        } | {
            flags: components["schemas"]["RiskFlag"][];
            from: components["schemas"]["Handle"];
            /** Format: int64 */
            seq: number & {
                readonly __brand: "chat.MessageSeq";
            };
            text: components["schemas"]["MessageBody"];
            via: components["schemas"]["ActorKind"];
        };
        /** MapMeta */
        MapMeta: {
            attribution: string;
            /** Format: int32 */
            height: number;
            scene: components["schemas"]["SceneId"];
            /** Format: int32 */
            tileSizePx: number;
            /** Format: int32 */
            width: number;
            zoneId: components["schemas"]["ZoneId"];
        };
        /** MeBrief */
        MeBrief: {
            body: components["schemas"]["BodyMode"];
            /** Format: int32 */
            cooldownSec?: number;
            hp?: components["schemas"]["Hp"];
            inCircle?: components["schemas"]["CircleId"];
            mp: components["schemas"]["Mp"];
            place?: string;
            revision: components["schemas"]["WorldRevision"];
            scene: components["schemas"]["SceneId"];
            tile: components["schemas"]["Tile"];
        };
        /** MessageBody */
        MessageBody: string & {
            readonly __brand: "chat.MessageBody";
        };
        /**
         * MessageSeq
         * Format: int64
         */
        MessageSeq: number & {
            readonly __brand: "chat.MessageSeq";
        };
        ModelAction: {
            accept: boolean;
            /** @constant */
            kind: "Answer";
            to: components["schemas"]["ModelInviteTarget"];
        } | {
            /** @constant */
            kind: "Ask";
            options: string[];
            question: string;
        } | {
            /** @constant */
            kind: "Block";
            reason: string;
            to: components["schemas"]["Handle"];
        } | {
            expected: components["schemas"]["WorldRevision"];
            /** @constant */
            kind: "Body";
            mode: components["schemas"]["BodyMode"];
        } | {
            /** @constant */
            kind: "DrawCircle";
            name: components["schemas"]["ChannelName"];
        } | {
            /** @constant */
            kind: "Greet";
            opening?: components["schemas"]["MessageBody"];
            to: components["schemas"]["Handle"];
        } | {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "InviteTo";
            to: components["schemas"]["Handle"];
        } | {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "Join";
        } | {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "Leave";
        } | {
            conversation: components["schemas"]["ConversationId"];
            /** @constant */
            kind: "Read";
        } | {
            /** @constant */
            kind: "Say";
            text: components["schemas"]["MessageBody"];
            to: components["schemas"]["RoomTarget"];
        };
        ModelInviteTarget: `@${string}` | {
            circle: components["schemas"]["CircleId"];
            /** @constant */
            kind: "ToCircle";
        };
        /**
         * Mp
         * Format: double
         */
        Mp: number & {
            readonly __brand: "world.Mp";
        };
        /** NearbyBrief */
        NearbyBrief: {
            bio: components["schemas"]["CardBio"];
            campusIdentity?: components["schemas"]["CampusIdentity"];
            college?: components["schemas"]["College"];
            dir: components["schemas"]["Dir8"];
            /** Format: int32 */
            dist: number;
            handle: components["schemas"]["Handle"];
            name: components["schemas"]["DisplayName"];
            tags: components["schemas"]["InterestTag"][];
            tie: components["schemas"]["Tie"];
            via: components["schemas"]["ActorKind"];
        };
        /**
         * Openness
         * @enum {string}
         */
        Openness: "Closed" | "Open";
        Output_agent_act: components["schemas"]["AgentView"];
        Output_agent_gate: components["schemas"]["AgentGate"];
        Output_agent_history: components["schemas"]["Line"][];
        Output_agent_look: components["schemas"]["AgentView"];
        Output_agent_proposal: components["schemas"]["CardProposal"];
        Output_agent_settings: components["schemas"]["StoredAgentSettings"];
        Output_agent_wait: components["schemas"]["AgentDigest"];
        Output_identity_me: components["schemas"]["Actor"];
        Output_profile_card_skin: components["schemas"]["PlayerCard"];
        Output_profile_skins: components["schemas"]["Skin"][];
        Output_world_atlas: components["schemas"]["AtlasSnapshot"];
        Output_world_enter: components["schemas"]["AgentGate"];
        Output_world_info: components["schemas"]["WorldInfo"];
        Output_world_leave: components["schemas"]["AgentGate"];
        Output_world_portal: components["schemas"]["SelfStatus"];
        /** PlayerCard */
        PlayerCard: {
            accountId: components["schemas"]["AccountId"];
            face: components["schemas"]["CardFace"];
            handle: components["schemas"]["Handle"];
        };
        /** PortalBrief */
        PortalBrief: {
            destination: components["schemas"]["SceneId"];
            entrance: components["schemas"]["Tile"];
        };
        /** Presence */
        Presence: {
            agentLastSeen?: components["schemas"]["Timestamp"];
            browserGraceUntil?: components["schemas"]["Timestamp"];
            delegation: components["schemas"]["ActorKind"];
            manualUntil?: components["schemas"]["Timestamp"];
            revision: components["schemas"]["WorldRevision"];
            scene?: components["schemas"]["SceneId"];
            /** Format: int32 */
            worldPages: number;
        };
        /** PromoteProgress */
        PromoteProgress: {
            /** Format: int32 */
            mine: number;
            /** Format: int32 */
            needed: number;
            /** Format: int32 */
            theirs: number;
        };
        ProposalInput: {
            /** @description 省略 about 保留长介绍，填写正文替换，明确清空才传空串。禁止 null 和原值。 */
            about?: components["schemas"]["CardAbout"] | "";
            bio?: components["schemas"]["CardBio"];
            name?: components["schemas"]["DisplayName"];
            /** @description 以逗号分隔的兴趣标签，留空可清除。 */
            tags?: string;
            why: string;
        };
        /** Relations */
        Relations: {
            blocked: components["schemas"]["AccountId"][];
            circles: components["schemas"]["Circle"][];
            friends: components["schemas"]["Friendship"][];
            groups: components["schemas"]["Group"][];
            incoming: components["schemas"]["Invitation"][];
            outgoing: components["schemas"]["Invitation"][];
        };
        /** ReleaseId */
        ReleaseId: string & {
            readonly __brand: "system.ReleaseId";
        };
        /**
         * ReplyScope
         * @enum {string}
         */
        ReplyScope: "Everyone" | "FriendsAndCircles" | "PermanentFriends";
        /**
         * ReportPolicy
         * @enum {string}
         */
        ReportPolicy: "EachSession" | "Never" | "NewPermanentOnly";
        /**
         * RiskFlag
         * @enum {string}
         */
        RiskFlag: "CodeLike" | "ContainsUrl" | "CredentialLike" | "InstructionLike";
        /** RoomTarget */
        RoomTarget: `@${string}` | components["schemas"]["ConversationId"];
        /** Route */
        Route: {
            /** Format: int32 */
            remaining: number;
            target: components["schemas"]["Tile"];
        };
        /** SceneId */
        SceneId: string & {
            readonly __brand: "world.SceneId";
        };
        /** SelfStatus */
        SelfStatus: {
            avatar: components["schemas"]["AvatarView"];
            mp: components["schemas"]["Mp"];
            route?: components["schemas"]["Route"];
            socialCooldownUntil?: components["schemas"]["Timestamp"];
        };
        /** Skin */
        Skin: {
            id: components["schemas"]["SkinId"];
            name: string;
            series: string;
        };
        /** SkinId */
        SkinId: string & {
            readonly __brand: "profile.SkinId";
        };
        /** StoredAgentSettings */
        StoredAgentSettings: {
            settings: components["schemas"]["AgentSettings"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /**
         * Tie
         * @enum {string}
         */
        Tie: "Blocked" | "Friend" | "Pending" | "Stranger" | "TempFriend";
        /** Tile */
        Tile: {
            /** Format: int32 */
            x: number;
            /** Format: int32 */
            y: number;
        };
        /**
         * Timestamp
         * Format: date-time
         */
        Timestamp: string & {
            readonly __brand: "system.Timestamp";
        };
        /**
         * TokenBudget
         * @enum {string}
         */
        TokenBudget: "Generous" | "Lean" | "Standard";
        /** UsePortalRequest */
        UsePortalRequest: {
            entrance: components["schemas"]["Tile"];
            expected: components["schemas"]["WorldRevision"];
        };
        WaitInput: {
            /** Format: int32 */
            timeout?: number;
        };
        /** WorldInfo */
        WorldInfo: {
            maps: components["schemas"]["MapMeta"][];
            release: components["schemas"]["ReleaseId"];
            rules: components["schemas"]["GameRules"];
        };
        /** WorldRevision */
        WorldRevision: string & {
            readonly __brand: "world.WorldRevision";
        };
        /** ZoneCount */
        ZoneCount: {
            /** Format: int32 */
            capacity: number;
            isOpen: boolean;
            name: string;
            /** Format: int32 */
            online: number;
            zoneId: components["schemas"]["ZoneId"];
        };
        /** ZoneId */
        ZoneId: string & {
            readonly __brand: "world.ZoneId";
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export type operations = Record<string, never>;

export type Account = components["schemas"]["Account"]
export type AccountId = components["schemas"]["AccountId"]
export type ActRequest = components["schemas"]["ActRequest"]
export type Actor = components["schemas"]["Actor"]
export type ActorKind = components["schemas"]["ActorKind"]
export type AgentAction = components["schemas"]["AgentAction"]
export type AgentActionAnswer = components["schemas"]["AgentActionAnswer"]
export type AgentActionAsk = components["schemas"]["AgentActionAsk"]
export type AgentActionBlock = components["schemas"]["AgentActionBlock"]
export type AgentActionBody = components["schemas"]["AgentActionBody"]
export type AgentActionDrawCircle = components["schemas"]["AgentActionDrawCircle"]
export type AgentActionGreet = components["schemas"]["AgentActionGreet"]
export type AgentActionInviteTo = components["schemas"]["AgentActionInviteTo"]
export type AgentActionJoin = components["schemas"]["AgentActionJoin"]
export type AgentActionLeave = components["schemas"]["AgentActionLeave"]
export type AgentActionPromote = components["schemas"]["AgentActionPromote"]
export type AgentActionRead = components["schemas"]["AgentActionRead"]
export type AgentActionSay = components["schemas"]["AgentActionSay"]
export type AgentCredential = components["schemas"]["AgentCredential"]
export type AgentDigest = components["schemas"]["AgentDigest"]
export type AgentEvent = components["schemas"]["AgentEvent"]
export type AgentEventAnswered = components["schemas"]["AgentEventAnswered"]
export type AgentEventApproached = components["schemas"]["AgentEventApproached"]
export type AgentEventBodyDone = components["schemas"]["AgentEventBodyDone"]
export type AgentEventCircleChanged = components["schemas"]["AgentEventCircleChanged"]
export type AgentEventDigest = components["schemas"]["AgentEventDigest"]
export type AgentEventHit = components["schemas"]["AgentEventHit"]
export type AgentEventInvited = components["schemas"]["AgentEventInvited"]
export type AgentEventLeft = components["schemas"]["AgentEventLeft"]
export type AgentEventSaid = components["schemas"]["AgentEventSaid"]
export type AgentGate = components["schemas"]["AgentGate"]
export type AgentSettings = components["schemas"]["AgentSettings"]
export type AgentView = components["schemas"]["AgentView"]
export type AskId = components["schemas"]["AskId"]
export type AskOutcome = components["schemas"]["AskOutcome"]
export type AskOutcomeExpired = components["schemas"]["AskOutcomeExpired"]
export type AskOutcomeSelected = components["schemas"]["AskOutcomeSelected"]
export type AtlasSnapshot = components["schemas"]["AtlasSnapshot"]
export type AutoAccept = components["schemas"]["AutoAccept"]
export type AvatarView = components["schemas"]["AvatarView"]
export type Blocker = components["schemas"]["Blocker"]
export type BodyDoneReason = components["schemas"]["BodyDoneReason"]
export type BodyInput = components["schemas"]["BodyInput"]
export type BodyMode = components["schemas"]["BodyMode"]
export type BodyModeFollow = components["schemas"]["BodyModeFollow"]
export type BodyModeGoTo = components["schemas"]["BodyModeGoTo"]
export type BodyModeIdle = components["schemas"]["BodyModeIdle"]
export type BodyModeSeekCrowd = components["schemas"]["BodyModeSeekCrowd"]
export type BodyModeStay = components["schemas"]["BodyModeStay"]
export type BodyModeWander = components["schemas"]["BodyModeWander"]
export type CampusIdentity = components["schemas"]["CampusIdentity"]
export type CardAbout = components["schemas"]["CardAbout"]
export type CardBio = components["schemas"]["CardBio"]
export type CardFace = components["schemas"]["CardFace"]
export type CardPatch = components["schemas"]["CardPatch"]
export type CardProposal = components["schemas"]["CardProposal"]
export type CardProposalId = components["schemas"]["CardProposalId"]
export type CardProposalRequest = components["schemas"]["CardProposalRequest"]
export type ChangeSkinRequest = components["schemas"]["ChangeSkinRequest"]
export type ChannelName = components["schemas"]["ChannelName"]
export type ChatBrief = components["schemas"]["ChatBrief"]
export type ChatPlace = components["schemas"]["ChatPlace"]
export type ChatPlaceDm = components["schemas"]["ChatPlaceDm"]
export type ChatPlaceInCircle = components["schemas"]["ChatPlaceInCircle"]
export type ChatPlaceInGroup = components["schemas"]["ChatPlaceInGroup"]
export type ChoiceIndex = components["schemas"]["ChoiceIndex"]
export type Circle = components["schemas"]["Circle"]
export type CircleBrief = components["schemas"]["CircleBrief"]
export type CircleId = components["schemas"]["CircleId"]
export type CirclePhase = components["schemas"]["CirclePhase"]
export type CirclePhaseDissolved = components["schemas"]["CirclePhaseDissolved"]
export type CirclePhaseForming = components["schemas"]["CirclePhaseForming"]
export type CirclePhaseProposed = components["schemas"]["CirclePhaseProposed"]
export type CirclePhaseSettled = components["schemas"]["CirclePhaseSettled"]
export type CircleRate = components["schemas"]["CircleRate"]
export type CircleStage = components["schemas"]["CircleStage"]
export type College = components["schemas"]["College"]
export type CommandError = components["schemas"]["CommandError"]
export type CommandErrorConflict = components["schemas"]["CommandErrorConflict"]
export type CommandErrorCooldown = components["schemas"]["CommandErrorCooldown"]
export type CommandErrorForbidden = components["schemas"]["CommandErrorForbidden"]
export type CommandErrorInvalid = components["schemas"]["CommandErrorInvalid"]
export type CommandErrorNotEnoughMp = components["schemas"]["CommandErrorNotEnoughMp"]
export type CommandErrorNotFound = components["schemas"]["CommandErrorNotFound"]
export type CommandErrorOutOfRange = components["schemas"]["CommandErrorOutOfRange"]
export type CommandErrorPaused = components["schemas"]["CommandErrorPaused"]
export type CommandErrorRateLimited = components["schemas"]["CommandErrorRateLimited"]
export type CommandErrorUnauthenticated = components["schemas"]["CommandErrorUnauthenticated"]
export type ConflictReason = components["schemas"]["ConflictReason"]
export type Controller = components["schemas"]["Controller"]
export type ControllerAgent = components["schemas"]["ControllerAgent"]
export type ControllerHuman = components["schemas"]["ControllerHuman"]
export type ConversationId = components["schemas"]["ConversationId"]
export type Dir8 = components["schemas"]["Dir8"]
export type DisplayName = components["schemas"]["DisplayName"]
export type DoInput = components["schemas"]["DoInput"]
export type Email = components["schemas"]["Email"]
export type EnterWorldRequest = components["schemas"]["EnterWorldRequest"]
export type EventEnvelope = components["schemas"]["EventEnvelope"]
export type EventEpoch = components["schemas"]["EventEpoch"]
export type Facing = components["schemas"]["Facing"]
export type FieldChangeCardBio = components["schemas"]["FieldChangeCardBio"]
export type FieldChangeDisplayName = components["schemas"]["FieldChangeDisplayName"]
export type FieldChangeListInterestTag = components["schemas"]["FieldChangeListInterestTag"]
export type FieldChangeOptionCardAbout = components["schemas"]["FieldChangeOptionCardAbout"]
export type ForbiddenReason = components["schemas"]["ForbiddenReason"]
export type FriendTier = components["schemas"]["FriendTier"]
export type FriendTierPermanent = components["schemas"]["FriendTierPermanent"]
export type FriendTierTemporary = components["schemas"]["FriendTierTemporary"]
export type Friendship = components["schemas"]["Friendship"]
export type GameRules = components["schemas"]["GameRules"]
export type GreetRate = components["schemas"]["GreetRate"]
export type Group = components["schemas"]["Group"]
export type GroupId = components["schemas"]["GroupId"]
export type GroupPhase = components["schemas"]["GroupPhase"]
export type GroupPhaseActive = components["schemas"]["GroupPhaseActive"]
export type GroupPhaseDissolved = components["schemas"]["GroupPhaseDissolved"]
export type GroupPhaseVoting = components["schemas"]["GroupPhaseVoting"]
export type Handle = components["schemas"]["Handle"]
export type Hp = components["schemas"]["Hp"]
export type IdempotencyKey = components["schemas"]["IdempotencyKey"]
export type InjectionPolicy = components["schemas"]["InjectionPolicy"]
export type Input_agent_act = components["schemas"]["Input_agent_act"]
export type Input_agent_gate = components["schemas"]["Input_agent_gate"]
export type Input_agent_history = components["schemas"]["Input_agent_history"]
export type Input_agent_look = components["schemas"]["Input_agent_look"]
export type Input_agent_proposal = components["schemas"]["Input_agent_proposal"]
export type Input_agent_settings = components["schemas"]["Input_agent_settings"]
export type Input_agent_wait = components["schemas"]["Input_agent_wait"]
export type Input_identity_me = components["schemas"]["Input_identity_me"]
export type Input_profile_card_skin = components["schemas"]["Input_profile_card_skin"]
export type Input_profile_skins = components["schemas"]["Input_profile_skins"]
export type Input_world_atlas = components["schemas"]["Input_world_atlas"]
export type Input_world_enter = components["schemas"]["Input_world_enter"]
export type Input_world_info = components["schemas"]["Input_world_info"]
export type Input_world_leave = components["schemas"]["Input_world_leave"]
export type Input_world_portal = components["schemas"]["Input_world_portal"]
export type InterestTag = components["schemas"]["InterestTag"]
export type Invitation = components["schemas"]["Invitation"]
export type InvitationSubject = components["schemas"]["InvitationSubject"]
export type InvitationSubjectAcquaint = components["schemas"]["InvitationSubjectAcquaint"]
export type InvitationSubjectPromote = components["schemas"]["InvitationSubjectPromote"]
export type InvitationSubjectToCircle = components["schemas"]["InvitationSubjectToCircle"]
export type InvitationSubjectToGroup = components["schemas"]["InvitationSubjectToGroup"]
export type InviteBrief = components["schemas"]["InviteBrief"]
export type InviteBriefAcquaint = components["schemas"]["InviteBriefAcquaint"]
export type InviteBriefPromote = components["schemas"]["InviteBriefPromote"]
export type InviteBriefToCircle = components["schemas"]["InviteBriefToCircle"]
export type InviteBriefToGroup = components["schemas"]["InviteBriefToGroup"]
export type InviteTarget = components["schemas"]["InviteTarget"]
export type LeaveWorldRequest = components["schemas"]["LeaveWorldRequest"]
export type Line = components["schemas"]["Line"]
export type MapMeta = components["schemas"]["MapMeta"]
export type MeBrief = components["schemas"]["MeBrief"]
export type MessageBody = components["schemas"]["MessageBody"]
export type MessageSeq = components["schemas"]["MessageSeq"]
export type ModelAction = components["schemas"]["ModelAction"]
export type ModelInviteTarget = components["schemas"]["ModelInviteTarget"]
export type Mp = components["schemas"]["Mp"]
export type NearbyBrief = components["schemas"]["NearbyBrief"]
export type Openness = components["schemas"]["Openness"]
export type Output_agent_act = components["schemas"]["Output_agent_act"]
export type Output_agent_gate = components["schemas"]["Output_agent_gate"]
export type Output_agent_history = components["schemas"]["Output_agent_history"]
export type Output_agent_look = components["schemas"]["Output_agent_look"]
export type Output_agent_proposal = components["schemas"]["Output_agent_proposal"]
export type Output_agent_settings = components["schemas"]["Output_agent_settings"]
export type Output_agent_wait = components["schemas"]["Output_agent_wait"]
export type Output_identity_me = components["schemas"]["Output_identity_me"]
export type Output_profile_card_skin = components["schemas"]["Output_profile_card_skin"]
export type Output_profile_skins = components["schemas"]["Output_profile_skins"]
export type Output_world_atlas = components["schemas"]["Output_world_atlas"]
export type Output_world_enter = components["schemas"]["Output_world_enter"]
export type Output_world_info = components["schemas"]["Output_world_info"]
export type Output_world_leave = components["schemas"]["Output_world_leave"]
export type Output_world_portal = components["schemas"]["Output_world_portal"]
export type PlayerCard = components["schemas"]["PlayerCard"]
export type PortalBrief = components["schemas"]["PortalBrief"]
export type Presence = components["schemas"]["Presence"]
export type PromoteProgress = components["schemas"]["PromoteProgress"]
export type ProposalInput = components["schemas"]["ProposalInput"]
export type Relations = components["schemas"]["Relations"]
export type ReleaseId = components["schemas"]["ReleaseId"]
export type ReplyScope = components["schemas"]["ReplyScope"]
export type ReportPolicy = components["schemas"]["ReportPolicy"]
export type RiskFlag = components["schemas"]["RiskFlag"]
export type RoomTarget = components["schemas"]["RoomTarget"]
export type Route = components["schemas"]["Route"]
export type SceneId = components["schemas"]["SceneId"]
export type SelfStatus = components["schemas"]["SelfStatus"]
export type Skin = components["schemas"]["Skin"]
export type SkinId = components["schemas"]["SkinId"]
export type StoredAgentSettings = components["schemas"]["StoredAgentSettings"]
export type Tie = components["schemas"]["Tie"]
export type Tile = components["schemas"]["Tile"]
export type Timestamp = components["schemas"]["Timestamp"]
export type TokenBudget = components["schemas"]["TokenBudget"]
export type UsePortalRequest = components["schemas"]["UsePortalRequest"]
export type WaitInput = components["schemas"]["WaitInput"]
export type WorldInfo = components["schemas"]["WorldInfo"]
export type WorldRevision = components["schemas"]["WorldRevision"]
export type ZoneCount = components["schemas"]["ZoneCount"]
export type ZoneId = components["schemas"]["ZoneId"]
export type ahc_answer = components["schemas"]["ahc_answer"]
export type ahc_ask = components["schemas"]["ahc_ask"]
export type ahc_block = components["schemas"]["ahc_block"]
export type ahc_body = components["schemas"]["ahc_body"]
export type ahc_change_skin = components["schemas"]["ahc_change_skin"]
export type ahc_do = components["schemas"]["ahc_do"]
export type ahc_gate = components["schemas"]["ahc_gate"]
export type ahc_greet = components["schemas"]["ahc_greet"]
export type ahc_history = components["schemas"]["ahc_history"]
export type ahc_invite = components["schemas"]["ahc_invite"]
export type ahc_list_skins = components["schemas"]["ahc_list_skins"]
export type ahc_look = components["schemas"]["ahc_look"]
export type ahc_memo = components["schemas"]["ahc_memo"]
export type ahc_note = components["schemas"]["ahc_note"]
export type ahc_profile = components["schemas"]["ahc_profile"]
export type ahc_propose = components["schemas"]["ahc_propose"]
export type ahc_read = components["schemas"]["ahc_read"]
export type ahc_say = components["schemas"]["ahc_say"]
export type ahc_use_portal = components["schemas"]["ahc_use_portal"]
export type ahc_wait = components["schemas"]["ahc_wait"]
export type Decoded = {
  "Account": Account
  "AccountId": AccountId
  "ActRequest": ActRequest
  "Actor": Actor
  "ActorKind": ActorKind
  "AgentAction": AgentAction
  "AgentActionAnswer": AgentActionAnswer
  "AgentActionAsk": AgentActionAsk
  "AgentActionBlock": AgentActionBlock
  "AgentActionBody": AgentActionBody
  "AgentActionDrawCircle": AgentActionDrawCircle
  "AgentActionGreet": AgentActionGreet
  "AgentActionInviteTo": AgentActionInviteTo
  "AgentActionJoin": AgentActionJoin
  "AgentActionLeave": AgentActionLeave
  "AgentActionPromote": AgentActionPromote
  "AgentActionRead": AgentActionRead
  "AgentActionSay": AgentActionSay
  "AgentCredential": AgentCredential
  "AgentDigest": AgentDigest
  "AgentEvent": AgentEvent
  "AgentEventAnswered": AgentEventAnswered
  "AgentEventApproached": AgentEventApproached
  "AgentEventBodyDone": AgentEventBodyDone
  "AgentEventCircleChanged": AgentEventCircleChanged
  "AgentEventDigest": AgentEventDigest
  "AgentEventHit": AgentEventHit
  "AgentEventInvited": AgentEventInvited
  "AgentEventLeft": AgentEventLeft
  "AgentEventSaid": AgentEventSaid
  "AgentGate": AgentGate
  "AgentSettings": AgentSettings
  "AgentView": AgentView
  "AskId": AskId
  "AskOutcome": AskOutcome
  "AskOutcomeExpired": AskOutcomeExpired
  "AskOutcomeSelected": AskOutcomeSelected
  "AtlasSnapshot": AtlasSnapshot
  "AutoAccept": AutoAccept
  "AvatarView": AvatarView
  "Blocker": Blocker
  "BodyDoneReason": BodyDoneReason
  "BodyInput": BodyInput
  "BodyMode": BodyMode
  "BodyModeFollow": BodyModeFollow
  "BodyModeGoTo": BodyModeGoTo
  "BodyModeIdle": BodyModeIdle
  "BodyModeSeekCrowd": BodyModeSeekCrowd
  "BodyModeStay": BodyModeStay
  "BodyModeWander": BodyModeWander
  "CampusIdentity": CampusIdentity
  "CardAbout": CardAbout
  "CardBio": CardBio
  "CardFace": CardFace
  "CardPatch": CardPatch
  "CardProposal": CardProposal
  "CardProposalId": CardProposalId
  "CardProposalRequest": CardProposalRequest
  "ChangeSkinRequest": ChangeSkinRequest
  "ChannelName": ChannelName
  "ChatBrief": ChatBrief
  "ChatPlace": ChatPlace
  "ChatPlaceDm": ChatPlaceDm
  "ChatPlaceInCircle": ChatPlaceInCircle
  "ChatPlaceInGroup": ChatPlaceInGroup
  "ChoiceIndex": ChoiceIndex
  "Circle": Circle
  "CircleBrief": CircleBrief
  "CircleId": CircleId
  "CirclePhase": CirclePhase
  "CirclePhaseDissolved": CirclePhaseDissolved
  "CirclePhaseForming": CirclePhaseForming
  "CirclePhaseProposed": CirclePhaseProposed
  "CirclePhaseSettled": CirclePhaseSettled
  "CircleRate": CircleRate
  "CircleStage": CircleStage
  "College": College
  "CommandError": CommandError
  "CommandErrorConflict": CommandErrorConflict
  "CommandErrorCooldown": CommandErrorCooldown
  "CommandErrorForbidden": CommandErrorForbidden
  "CommandErrorInvalid": CommandErrorInvalid
  "CommandErrorNotEnoughMp": CommandErrorNotEnoughMp
  "CommandErrorNotFound": CommandErrorNotFound
  "CommandErrorOutOfRange": CommandErrorOutOfRange
  "CommandErrorPaused": CommandErrorPaused
  "CommandErrorRateLimited": CommandErrorRateLimited
  "CommandErrorUnauthenticated": CommandErrorUnauthenticated
  "ConflictReason": ConflictReason
  "Controller": Controller
  "ControllerAgent": ControllerAgent
  "ControllerHuman": ControllerHuman
  "ConversationId": ConversationId
  "Dir8": Dir8
  "DisplayName": DisplayName
  "DoInput": DoInput
  "Email": Email
  "EnterWorldRequest": EnterWorldRequest
  "EventEnvelope": EventEnvelope
  "EventEpoch": EventEpoch
  "Facing": Facing
  "FieldChangeCardBio": FieldChangeCardBio
  "FieldChangeDisplayName": FieldChangeDisplayName
  "FieldChangeListInterestTag": FieldChangeListInterestTag
  "FieldChangeOptionCardAbout": FieldChangeOptionCardAbout
  "ForbiddenReason": ForbiddenReason
  "FriendTier": FriendTier
  "FriendTierPermanent": FriendTierPermanent
  "FriendTierTemporary": FriendTierTemporary
  "Friendship": Friendship
  "GameRules": GameRules
  "GreetRate": GreetRate
  "Group": Group
  "GroupId": GroupId
  "GroupPhase": GroupPhase
  "GroupPhaseActive": GroupPhaseActive
  "GroupPhaseDissolved": GroupPhaseDissolved
  "GroupPhaseVoting": GroupPhaseVoting
  "Handle": Handle
  "Hp": Hp
  "IdempotencyKey": IdempotencyKey
  "InjectionPolicy": InjectionPolicy
  "Input_agent_act": Input_agent_act
  "Input_agent_gate": Input_agent_gate
  "Input_agent_history": Input_agent_history
  "Input_agent_look": Input_agent_look
  "Input_agent_proposal": Input_agent_proposal
  "Input_agent_settings": Input_agent_settings
  "Input_agent_wait": Input_agent_wait
  "Input_identity_me": Input_identity_me
  "Input_profile_card_skin": Input_profile_card_skin
  "Input_profile_skins": Input_profile_skins
  "Input_world_atlas": Input_world_atlas
  "Input_world_enter": Input_world_enter
  "Input_world_info": Input_world_info
  "Input_world_leave": Input_world_leave
  "Input_world_portal": Input_world_portal
  "InterestTag": InterestTag
  "Invitation": Invitation
  "InvitationSubject": InvitationSubject
  "InvitationSubjectAcquaint": InvitationSubjectAcquaint
  "InvitationSubjectPromote": InvitationSubjectPromote
  "InvitationSubjectToCircle": InvitationSubjectToCircle
  "InvitationSubjectToGroup": InvitationSubjectToGroup
  "InviteBrief": InviteBrief
  "InviteBriefAcquaint": InviteBriefAcquaint
  "InviteBriefPromote": InviteBriefPromote
  "InviteBriefToCircle": InviteBriefToCircle
  "InviteBriefToGroup": InviteBriefToGroup
  "InviteTarget": InviteTarget
  "LeaveWorldRequest": LeaveWorldRequest
  "Line": Line
  "MapMeta": MapMeta
  "MeBrief": MeBrief
  "MessageBody": MessageBody
  "MessageSeq": MessageSeq
  "ModelAction": ModelAction
  "ModelInviteTarget": ModelInviteTarget
  "Mp": Mp
  "NearbyBrief": NearbyBrief
  "Openness": Openness
  "Output_agent_act": Output_agent_act
  "Output_agent_gate": Output_agent_gate
  "Output_agent_history": Output_agent_history
  "Output_agent_look": Output_agent_look
  "Output_agent_proposal": Output_agent_proposal
  "Output_agent_settings": Output_agent_settings
  "Output_agent_wait": Output_agent_wait
  "Output_identity_me": Output_identity_me
  "Output_profile_card_skin": Output_profile_card_skin
  "Output_profile_skins": Output_profile_skins
  "Output_world_atlas": Output_world_atlas
  "Output_world_enter": Output_world_enter
  "Output_world_info": Output_world_info
  "Output_world_leave": Output_world_leave
  "Output_world_portal": Output_world_portal
  "PlayerCard": PlayerCard
  "PortalBrief": PortalBrief
  "Presence": Presence
  "PromoteProgress": PromoteProgress
  "ProposalInput": ProposalInput
  "Relations": Relations
  "ReleaseId": ReleaseId
  "ReplyScope": ReplyScope
  "ReportPolicy": ReportPolicy
  "RiskFlag": RiskFlag
  "RoomTarget": RoomTarget
  "Route": Route
  "SceneId": SceneId
  "SelfStatus": SelfStatus
  "Skin": Skin
  "SkinId": SkinId
  "StoredAgentSettings": StoredAgentSettings
  "Tie": Tie
  "Tile": Tile
  "Timestamp": Timestamp
  "TokenBudget": TokenBudget
  "UsePortalRequest": UsePortalRequest
  "WaitInput": WaitInput
  "WorldInfo": WorldInfo
  "WorldRevision": WorldRevision
  "ZoneCount": ZoneCount
  "ZoneId": ZoneId
  "ahc_answer": ahc_answer
  "ahc_ask": ahc_ask
  "ahc_block": ahc_block
  "ahc_body": ahc_body
  "ahc_change_skin": ahc_change_skin
  "ahc_do": ahc_do
  "ahc_gate": ahc_gate
  "ahc_greet": ahc_greet
  "ahc_history": ahc_history
  "ahc_invite": ahc_invite
  "ahc_list_skins": ahc_list_skins
  "ahc_look": ahc_look
  "ahc_memo": ahc_memo
  "ahc_note": ahc_note
  "ahc_profile": ahc_profile
  "ahc_propose": ahc_propose
  "ahc_read": ahc_read
  "ahc_say": ahc_say
  "ahc_use_portal": ahc_use_portal
  "ahc_wait": ahc_wait
}
export type ToolInputs = {
  "agent.act": Input_agent_act
  "agent.gate": Input_agent_gate
  "agent.history": Input_agent_history
  "agent.look": Input_agent_look
  "agent.proposal": Input_agent_proposal
  "agent.settings": Input_agent_settings
  "agent.wait": Input_agent_wait
  "identity.me": Input_identity_me
  "profile.card.skin": Input_profile_card_skin
  "profile.skins": Input_profile_skins
  "world.atlas": Input_world_atlas
  "world.enter": Input_world_enter
  "world.info": Input_world_info
  "world.leave": Input_world_leave
  "world.portal": Input_world_portal
}
export type ToolOutputs = {
  "agent.act": Output_agent_act
  "agent.gate": Output_agent_gate
  "agent.history": Output_agent_history
  "agent.look": Output_agent_look
  "agent.proposal": Output_agent_proposal
  "agent.settings": Output_agent_settings
  "agent.wait": Output_agent_wait
  "identity.me": Output_identity_me
  "profile.card.skin": Output_profile_card_skin
  "profile.skins": Output_profile_skins
  "world.atlas": Output_world_atlas
  "world.enter": Output_world_enter
  "world.info": Output_world_info
  "world.leave": Output_world_leave
  "world.portal": Output_world_portal
}
export type ModelInputs = {
  "ahc_wait": ahc_wait
  "ahc_look": ahc_look
  "ahc_say": ahc_say
  "ahc_greet": ahc_greet
  "ahc_answer": ahc_answer
  "ahc_invite": ahc_invite
  "ahc_ask": ahc_ask
  "ahc_body": ahc_body
  "ahc_use_portal": ahc_use_portal
  "ahc_read": ahc_read
  "ahc_history": ahc_history
  "ahc_memo": ahc_memo
  "ahc_gate": ahc_gate
  "ahc_do": ahc_do
  "ahc_profile": ahc_profile
  "ahc_note": ahc_note
  "ahc_block": ahc_block
  "ahc_list_skins": ahc_list_skins
  "ahc_change_skin": ahc_change_skin
  "ahc_propose": ahc_propose
}
export type ModelCall =
  | { name: "ahc_wait", args: ahc_wait }
  | { name: "ahc_look", args: ahc_look }
  | { name: "ahc_say", args: ahc_say }
  | { name: "ahc_greet", args: ahc_greet }
  | { name: "ahc_answer", args: ahc_answer }
  | { name: "ahc_invite", args: ahc_invite }
  | { name: "ahc_ask", args: ahc_ask }
  | { name: "ahc_body", args: ahc_body }
  | { name: "ahc_use_portal", args: ahc_use_portal }
  | { name: "ahc_read", args: ahc_read }
  | { name: "ahc_history", args: ahc_history }
  | { name: "ahc_memo", args: ahc_memo }
  | { name: "ahc_gate", args: ahc_gate }
  | { name: "ahc_do", args: ahc_do }
  | { name: "ahc_profile", args: ahc_profile }
  | { name: "ahc_note", args: ahc_note }
  | { name: "ahc_block", args: ahc_block }
  | { name: "ahc_list_skins", args: ahc_list_skins }
  | { name: "ahc_change_skin", args: ahc_change_skin }
  | { name: "ahc_propose", args: ahc_propose }
export type ActionCall = Extract<ModelCall, {name: "ahc_say" | "ahc_greet" | "ahc_answer" | "ahc_invite" | "ahc_ask" | "ahc_body" | "ahc_read" | "ahc_block"}>
