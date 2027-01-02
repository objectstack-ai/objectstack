// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PlatformTranslationData } from '@objectstack/spec/system';
import { countryOptionLabels } from '../manifests/company.manifest.js';

/**
 * English (en) — built-in settings manifest translations.
 *
 * Mirrors literals in `manifests/{mail,branding,storage}.manifest.ts`.
 * Keeping them explicit here lets the resolver chain (locale → fallback → literal)
 * always have at least an English entry to fall back to.
 */
export const en: PlatformTranslationData = {
  settingsCommon: {
    sourceLabels: {
      env: 'Env',
      global: 'Global',
      tenant: 'Organization',
      user: 'User',
      default: 'Default',
    },
  },
  settings: {
    mail: {
      title: 'Email Channel',
      description: "Which server or provider sends this system's email. Set it up so that invitations, password resets and notifications can go out. It affects the whole system.",
      groups: {
        provider: { title: 'Provider', description: 'Choose how this system sends outbound email.' },
        smtp: { title: 'SMTP' },
        api_key: { title: 'API key' },
        from_address: { title: 'From address' },
        delivery: { title: 'Delivery', description: 'How outbound mail is handed to the provider.' },
        notifications: { title: 'Notification mail', description: 'What notification mail shows its recipients.' },
      },
      keys: {
        provider: {
          label: 'Provider',
          help: 'Only providers this server can actually deliver through are listed. '
            + 'SendGrid and Amazon SES are configured as SMTP.',
          options: {
            smtp: 'SMTP',
            resend: 'Resend',
            postmark: 'Postmark',
            log: 'None (log only — no real delivery)',
          },
        },
        smtp_host: { label: 'Host', help: 'Example: smtp.example.com' },
        smtp_port: { label: 'Port' },
        smtp_secure: { label: 'Use TLS' },
        smtp_user: { label: 'Username' },
        smtp_password: { label: 'Password' },
        api_key: { label: 'API key' },
        from_email: { label: 'From email', help: 'Example: no-reply@example.com' },
        from_name: {
          label: 'From name',
          help: 'Leave empty to use the product name (Branding), or the name this deployment was set up with.',
        },
        queue_delivery: {
          label: 'Durable queue delivery',
          help: 'Hand each message to the job queue instead of sending it inline, so a failed delivery is '
            + 'retried with backoff by a worker and survives a restart. Requires the queue capability with a '
            + 'durable adapter. "Send test email" always sends inline.',
        },
        sender_avatar_outside_recipients: {
          label: 'Show the sender\'s picture to outside recipients',
          help: 'A notification mail shows the picture of the person who acted, attached inside the message. Members of the organization see it whenever there is one; recipients outside the organization see it only when this is on.',
        },
      },
      actions: {
        test: { label: 'Send test email' },
      },
    },

    // The page's title; every other string still comes from
    // `manifests/sms.manifest.ts`'s literals (#39057).
    sms: {
      title: 'SMS Channel',
    },
    branding: {
      title: 'Branding',
      description:
        'The name, logo and colour the console and the sign-in page show. ' +
        'A value left unset falls back to the deployment\'s own branding.',
      groups: {
        identity: { title: 'Identity' },
        appearance: { title: 'Appearance' },
      },
      keys: {
        workspace_name: {
          label: 'Product name',
          help:
            'The product name in the console, on the sign-in page and in the browser title, ' +
            'and in sign-in emails, the authenticator app and MCP sign-in. ' +
            'Leave empty to use the name this deployment was set up with. ' +
            'This is not the organization\'s own name, which is changed at the top of Company Settings → Company Information.',
        },
        accent_color: {
          label: 'Browser and sign-in colour',
          help: 'The colour of the browser tab bar and the installed app, and the main colour of the sign-in, sign-up and password pages. Each app keeps its own colours.',
        },
        logo_url: {
          label: 'Logo URL',
          help: 'Shown on the sign-in page, the loading screen and the home header. Example: https://…/logo.svg',
        },
      },
    },

    company: {
      title: 'Company Information',
      description: "Your company's legal name, registered address, tax IDs and main contact. Fill it in when you first set up, and update it when they change. It affects this organization only.",
      groups: {
        identity: { title: 'Identity' },
        address: { title: 'Registered address' },
        contact: { title: 'Contact' },
      },
      keys: {
        legal_name: { label: 'Legal name', help: 'Registered legal name of the organization, for contracts and invoices. Until you save one, it is the same as the organization\'s name.' },
        registration_number: { label: 'Registration number', help: 'Company registration / incorporation number (e.g. EIN).' },
        tax_id: { label: 'Tax / VAT ID', help: 'Shown on invoices (e.g. VAT, GST, ABN).' },
        address_line1: { label: 'Address line 1' },
        address_line2: { label: 'Address line 2' },
        city: { label: 'City' },
        state: { label: 'State / Province' },
        postal_code: { label: 'Postal code' },
        country: {
          label: 'Country',
          help: 'Country of the registered address. Type a country name and pick it from the list.',
          options: countryOptionLabels('en'),
        },
        phone: { label: 'Phone', help: 'The main business phone number. Any format is accepted; include the country code, e.g. +1 415 555 0100 (E.164).' },
        website: { label: 'Website', help: 'Example: https://example.com' },
        primary_contact_name: { label: 'Primary contact name' },
        primary_contact_email: { label: 'Primary contact email', help: 'Example: ops@example.com' },
      },
    },

    localization: {
      title: 'Language & Region',
      description: "This organization's default time zone, language, country, currency and fiscal year. Check them when you first set up: dates and amounts follow them. It affects this organization only.",
      groups: {
        region: { title: 'Region' },
        finance: { title: 'Finance' },
      },
      keys: {
        timezone: { label: 'Default timezone', help: 'Decides what "today" means in formulas, how reports group dates, and how dates and times are shown. Search by city or by IANA time zone name (e.g. Europe/Paris).' },
        locale: { label: 'Default language', help: 'Sets the language for messages and how numbers and dates are formatted. Takes a BCP-47 language tag, e.g. en-US.' },
        default_country: {
          label: 'Default country',
          help: 'Used for address and phone defaults. Type a country name and pick it from the list.',
          options: countryOptionLabels('en'),
        },
        currency: { label: 'Default currency' },
        fiscal_year_start: { label: 'Fiscal year start' },
      },
    },

    auth: {
      title: 'Sign-in Methods',
      description: 'How people register and sign in, and the rules for passwords and sessions. Change it when you want to open up or tighten sign-in. It affects everyone in the whole system.',
      groups: {
        email_password: {
          title: 'Email and password',
          description: 'Control local email/password sign-in and self-service registration.',
        },
        membership: {
          title: 'Membership',
          description: 'What a newly created user joins. Pairs with self-service registration above.',
        },
        audience: {
          title: 'Audience',
          description: 'Who may become a user of this system\'s apps. Allowlisted email domains always force email verification on. Open forces it on unless the deployment turns it off; a value saved in this console cannot. Invitations, admin-created users, SCIM provisioning, and enterprise SSO are admitted under every posture.',
        },
        password_policy: {
          title: 'Password policy',
          description: 'Length bounds enforced by the auth provider on sign-up and password reset.',
        },
        sessions: {
          title: 'Sessions',
          description: 'How long a signed-in session stays valid.',
        },
        social: {
          title: 'Social sign-in',
          description:
            'Configure the built-in Google sign-in provider. Credentials set in the server configuration still win.',
        },
      },
      keys: {
        email_password_enabled: {
          label: 'Enable email/password login',
          confirmOffText: 'People who sign in with a password will need another way in.',
        },
        signup_enabled: {
          label: 'Allow email sign-up',
          help: 'Opens the email-and-password sign-up form. Who it admits is decided by the Self-registration audience below: under Invitation only, only an address holding a pending invitation; under Allowlisted email domains, the allowlisted domains and invited addresses; under Open, anyone. Off closes the form under every audience, invitations included.',
        },
        require_email_verification: { label: 'Require email verification' },
        membership_policy: {
          label: 'New user membership',
          help: 'Automatic binds every new user to the default organization. Invitation only grants membership solely through an explicit act — creating an organization, accepting an invitation, an admin adding them, or SSO just-in-time provisioning.',
          options: {
            auto: 'Join the default organization automatically',
            'invite-only': 'Invitation only — never join automatically',
          },
        },
        audience_posture: {
          label: 'Self-registration audience',
          help: 'Invitation only closes self-registration: people become users only when an administrator invites, creates or imports them, or through directory provisioning (SCIM) or enterprise single sign-on. Allowlisted email domains opens it to the domains listed below. Open admits anyone. Both Allowlisted email domains and Open need the self-registration permission set below. Allowlisted email domains always requires email verification. Open requires it unless the server configuration turns it off; turning it off in this console is refused under Open.',
          options: {
            invite_only: 'Invitation only — no self-registration (default)',
            email_domain: 'Allowlisted email domains only',
            open: 'Open — anyone may self-register',
          },
        },
        audience_allowed_email_domains: {
          label: 'Allowed email domains',
          help: 'Bare domains, one per line or comma-separated (e.g. acme.com). Matching is exact and case-insensitive; subdomains need their own entries; no wildcards.',
        },
        audience_self_registration_permission_set: {
          label: 'Self-registration permission set',
          help: 'Name of the permission set each self-registered user receives. The standard member set is fine; the full administrator set is refused. Required whenever the audience allows self-registration.',
        },
        password_min_length: { label: 'Minimum password length' },
        password_max_length: { label: 'Maximum password length', help: 'Guards against denial-of-service via very long password hashing.' },
        session_expiry_days: { label: 'Session lifetime (days)', help: 'A session expires this many days after sign-in.' },
        session_refresh_days: { label: 'Refresh threshold (days)', help: 'An active session is extended when it is older than this.' },
        google_enabled: {
          label: 'Enable Google login',
          help: 'Offers Google sign-in once a client ID and a client secret are both available: saved below, or set in the server configuration, which wins over saved values. Until both are available, the login page shows no Google button, even while this is on. Off withdraws Google sign-in even when the server sets both. Create the OAuth client in Google Cloud Console.',
        },
        google_client_id: {
          label: 'Google client ID',
          help: 'OAuth client ID from Google Cloud Console. It can also be set in the server configuration.',
        },
        google_client_secret: {
          label: 'Google client secret',
          help: 'Stored encrypted at rest. It can also be set in the server configuration.',
        },
      },
    },

    calendar_feeds: {
      title: 'Calendar subscriptions',
      description: 'Whether members of this organization may subscribe to calendar views from Apple Calendar, Google Calendar or Outlook through a private link.',
      keys: {
        enabled: {
          label: 'Allow calendar subscriptions',
          help: 'When on, a member can make a private link to a calendar view and add it to their own calendar app; the app reads only what that member can see. Turning it off stops every link of this organization at once, and no new link can be made. Turning it back on restores the links that were not deleted.',
        },
      },
    },

    access_policy: {
      title: 'Access policy',
      description: 'This organization\'s sign-in restrictions. The deployment\'s authentication settings always apply; these can only add to them.',
      groups: {
        network: { title: 'Network', description: 'Where members of this organization may sign in from.' },
        sessions: { title: 'Sessions', description: 'How long a member\'s session stays valid. Each limit can only be shorter than the deployment\'s.' },
        multi_factor: { title: 'Multi-factor', description: 'Who in this organization must protect their account with an authenticator app (TOTP).' },
      },
      keys: {
        allowed_ip_ranges: { label: 'Allowed IP ranges' },
        session_idle_timeout_minutes: { label: 'Idle timeout (minutes)' },
        session_absolute_max_hours: { label: 'Absolute session lifetime (hours)' },
        max_concurrent_sessions_per_user: { label: 'Max concurrent sessions per user' },
        mfa_required: {
          label: 'Require multi-factor authentication',
          options: { off: 'Off', administrators: 'Administrators', everyone: 'Everyone' },
        },
      },
    },

    storage: {
      title: 'File Storage',
      description: "Where attachments and other uploaded files are kept: on this server's own disk or in object storage. Decide before people start uploading. It affects the whole system.",
      groups: {
        adapter: { title: 'Backend', description: 'Choose where uploaded files are stored.' },
        local: { title: 'Local' },
        s3: { title: 'S3' },
        limits: { title: 'Limits' },
      },
      keys: {
        adapter: {
          label: 'Adapter',
          options: { local: 'Local filesystem', s3: 'S3 / S3-compatible' },
        },
        local_root: { label: 'Root directory',
          help: 'Filesystem path under which files are stored. Relative paths resolve from the server CWD.' },
        s3_bucket: { label: 'Bucket',
          help: 'Shared host bucket. Per-environment files are namespaced via the projects/<environmentId>/ prefix.' },
        s3_region: { label: 'Region', help: 'Example: us-east-1' },
        s3_endpoint: { label: 'Endpoint',
          help: 'Custom endpoint for S3-compatible providers (R2, MinIO, Wasabi). Leave blank for AWS S3.' },
        s3_access_key_id: { label: 'Access key ID' },
        s3_secret_access_key: { label: 'Secret access key' },
        s3_force_path_style: { label: 'Force path-style URLs',
          help: 'Enable for MinIO and most S3-compatible providers; disable for AWS S3.' },
        presigned_ttl: { label: 'Presigned URL TTL (seconds)' },
        session_ttl: { label: 'Upload session TTL (seconds)',
          help: 'How long a chunked-upload session stays resumable.' },
        max_upload_mb: { label: 'Max upload size (MB)' },
      },
      actions: {
        test: { label: 'Test connection' },
      },
      banners: {
        adapter_switch_warning: { title: 'Existing files are not migrated',
          text: 'Switching adapter does not migrate existing files — files uploaded under the '
            + 'previous adapter become unreachable through the new one.' },
      },
    },

    ai: {
      title: 'AI Model Service',
      description: "Which provider, model and key the platform's AI uses. Set it up before you use AI features. It affects the whole system.",
      groups: {
        provider: { title: 'Providers',
          description: 'Turn on each provider whose models may be used. The default provider is always on.' },
        structured_output: { title: 'Structured output',
          description: 'The model used for calls that must answer in a fixed data shape. Leave blank to use the default model.' },
        gateway: { title: 'Vercel AI Gateway',
          description: 'Multi-provider router. The model is written provider/model, e.g. anthropic/claude-sonnet-4.6.' },
        openai: { title: 'OpenAI' },
        anthropic: { title: 'Anthropic' },
        google: { title: 'Google' },
        defaults: { title: 'Generation defaults',
          description: 'Applied when an agent or chat request does not specify its own value.' },
        embedder: { title: 'Embedder',
          description:
            'Text → vector provider used by knowledge sources and RAG. ' +
            'Independent from the chat provider above. ' +
            'Once a provider is saved and the server restarted, the content fields each knowledge source lists are sent ' +
            'to this provider for every row the source matches, and the provider bills for them.' },
      },
      keys: {
        provider: {
          label: 'Default provider',
          help: 'Serves every request that names no model.',
          options: {
            gateway: 'Vercel AI Gateway',
            openai: 'OpenAI',
            anthropic: 'Anthropic',
            google: 'Google Generative AI',
          },
        },
        gateway_model: { label: 'Gateway model',
          help: 'Used instead of the model set in the server configuration. Example: anthropic/claude-sonnet-4.6' },
        gateway_api_key: { label: 'Gateway API key',
          help: 'Optional — required only if the gateway enforces auth.' },
        openai_api_key: { label: 'OpenAI API key',
          help: 'Used instead of the key set in the server configuration. Stored encrypted at rest.' },
        openai_model: { label: 'Model',
          help: 'Default model id. Per-agent overrides take precedence.' },
        openai_base_url: { label: 'Base URL',
          help: 'Override for Azure OpenAI or self-hosted gateways. Leave blank for api.openai.com.' },
        anthropic_api_key: { label: 'Anthropic API key',
          help: 'Used instead of the key set in the server configuration. Stored encrypted at rest.' },
        anthropic_model: { label: 'Model' },
        google_api_key: { label: 'Google API key',
          help: 'Used instead of the key set in the server configuration. Stored encrypted at rest.' },
        google_model: { label: 'Model' },
        temperature: { label: 'Temperature',
          help: '0 = deterministic, 2 = highly creative. The built-in assistant uses 0.2 until this is changed. An agent or a request with its own temperature keeps it. Some models ignore this setting, mainly those that reason before they answer.' },
        max_tokens: { label: 'Max output tokens',
          help: 'The most tokens the model may write in one call, its thinking included. A low value cuts answers short. Leave blank to use the model\'s own limit. An agent or a request with its own limit keeps it.' },
        request_timeout_ms: { label: 'Request timeout (ms)',
          help: 'How long one call to the model may take before it is stopped. One answer can take several calls. Leave blank to use the AI service\'s own limit.' },
        default_model: { label: 'Default model', help: 'One of the default provider\'s models. Leave blank to use its first model.' },
        gateway_enabled: { label: 'Vercel AI Gateway' },
        openai_enabled: { label: 'OpenAI' },
        anthropic_enabled: { label: 'Anthropic' },
        google_enabled: { label: 'Google Generative AI' },
        deepseek_enabled: { label: 'DeepSeek' },
        dashscope_enabled: { label: 'Alibaba Cloud DashScope' },
        cloudflare_enabled: { label: 'Cloudflare AI Gateway' },
        siliconflow_enabled: { label: 'SiliconFlow' },
        openrouter_enabled: { label: 'OpenRouter' },
        gateway_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        openai_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        anthropic_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        google_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        deepseek_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        dashscope_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        cloudflare_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        siliconflow_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        openrouter_models: { label: 'More models', help: 'Further model ids of this provider, one per line. The model above comes first.' },
        structured_output_provider: { label: 'Provider', help: 'A provider that is on. Leave blank to use the default provider.' },
        structured_output_model: { label: 'Model', help: 'One of that provider\'s models. Leave blank to use its first model.' },
        embedder_provider: {
          label: 'Provider',
          help: 'Read when the server starts: a saved change to any embedder setting takes effect after the next restart.',
          options: {
            none: 'Disabled (no embeddings)',
            openai: 'OpenAI',
            azure: 'Azure OpenAI',
            dashscope: 'Alibaba Cloud DashScope',
            zhipu: 'Zhipu BigModel',
            siliconflow: 'SiliconFlow',
            doubao: 'Volcano Engine Doubao',
            minimax: 'MiniMax',
            ollama: 'Ollama (local)',
            custom: 'Custom (OpenAI-compatible)',
          },
        },
        embedder_api_key: { label: 'Embedder API key',
          help: 'Bearer token sent as Authorization header. For Ollama any non-empty value works.' },
        embedder_model: { label: 'Model',
          help: 'Examples — OpenAI: text-embedding-3-small · DashScope: text-embedding-v3 · Zhipu: embedding-3 · SiliconFlow: BAAI/bge-m3 · Ollama: bge-m3' },
        embedder_base_url: { label: 'Base URL',
          help: 'Endpoint root (without /embeddings). Auto-filled from preset; override for proxies or self-hosted gateways.' },
        embedder_dimensions: { label: 'Dimensions',
          help: 'Override output dimensionality (Matryoshka models only). Leave blank to use the model default.' },
        embedder_batch_size: { label: 'Batch size',
          help: 'Chunks sent to the embedding provider in one request. Reduce if hitting provider rate / size limits.' },
      },
      actions: {
        test: { label: 'Test connection' },
        test_gateway: { label: 'Test connection' },
        test_openai: { label: 'Test connection' },
        test_anthropic: { label: 'Test connection' },
        test_google: { label: 'Test connection' },
        test_deepseek: { label: 'Test connection' },
        test_dashscope: { label: 'Test connection' },
        test_cloudflare: { label: 'Test connection' },
        test_siliconflow: { label: 'Test connection' },
        test_openrouter: { label: 'Test connection' },
        test_embedder: { label: 'Test embedder' },
        reset: { label: 'Reset to environment defaults' },
      },
    },

    // The page's title; every other string still comes from the literals of
    // `@objectstack/objectql`'s lifecycle manifest (#39057).
    lifecycle: {
      title: 'Data Retention',
    },
    knowledge: {
      title: 'Knowledge',
      description:
        'Indexing defaults for knowledge sources. The embedding provider is set in AI Model Service → Embedder; ' +
        'a saved provider takes effect after a server restart. ' +
        'Knowledge sources themselves are created in App Studio → AI → Knowledge Sources.',
      groups: {
        indexing: { title: 'Indexing defaults',
          description: 'A value set on a knowledge source itself wins over these defaults.' },
      },
      keys: {
        chunk_target: { label: 'Longest passage (characters)',
          help: 'The longest a passage can be, in characters, when the knowledge service splits a document; passages can be shorter. A size set on a knowledge source itself wins; the embedding model\'s input limit can lower it.' },
      },
    },
  },
};
