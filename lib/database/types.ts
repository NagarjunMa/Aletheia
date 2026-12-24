export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      dashboard_generation_activity: {
        Row: {
          id: string;
          user_id: string;
          category: string;
          status: number;
          requested_answers: number;
          successful_outputs: number;
          provider_attempts: number | null;
          created_at: string;
        };
        Insert: {
          id: string;
          user_id: string;
          category: string;
          status: number;
          requested_answers: number;
          successful_outputs: number;
          provider_attempts?: number | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          category?: string;
          status?: number;
          requested_answers?: number;
          successful_outputs?: number;
          provider_attempts?: number | null;
          created_at?: string;
        };
        Relationships: [];
      };
      dashboard_activity_coverage: {
        Row: { singleton: boolean; started_at: string };
        Insert: { singleton?: boolean; started_at?: string };
        Update: { singleton?: boolean; started_at?: string };
        Relationships: [];
      };
      candidate_evidence: {
        Row: {
          fact_review: Json;
          actions: string;
          confirmed_at: string | null;
          context: string;
          created_at: string;
          id: string;
          kind: string;
          links: string[];
          metrics: string[];
          outcome: string;
          skills: string[];
          sort_order: number;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          fact_review?: Json;
          actions: string;
          confirmed_at?: string | null;
          context?: string;
          created_at?: string;
          id?: string;
          kind: string;
          links?: string[];
          metrics?: string[];
          outcome?: string;
          skills?: string[];
          sort_order?: number;
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          fact_review?: Json;
          actions?: string;
          confirmed_at?: string | null;
          context?: string;
          created_at?: string;
          id?: string;
          kind?: string;
          links?: string[];
          metrics?: string[];
          outcome?: string;
          skills?: string[];
          sort_order?: number;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "candidate_evidence_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      candidate_claims: {
        Row: {
          approved_at: string | null;
          created_at: string;
          evidence_id: string | null;
          id: string;
          kind: string;
          resume_id: string | null;
          short_id: string;
          short_statement: string | null;
          sort_order: number;
          source_end: number;
          source_field: string;
          source_hash: string;
          source_start: number;
          statement: string;
          updated_at: string;
          user_edited: boolean;
          user_id: string;
        };
        Insert: {
          approved_at?: string | null;
          created_at?: string;
          evidence_id?: string | null;
          id?: string;
          kind: string;
          resume_id?: string | null;
          short_id?: string;
          short_statement?: string | null;
          sort_order?: number;
          source_end?: number;
          source_field: string;
          source_hash: string;
          source_start?: number;
          statement: string;
          updated_at?: string;
          user_edited?: boolean;
          user_id: string;
        };
        Update: {
          approved_at?: string | null;
          created_at?: string;
          evidence_id?: string | null;
          id?: string;
          kind?: string;
          resume_id?: string | null;
          short_id?: string;
          short_statement?: string | null;
          sort_order?: number;
          source_end?: number;
          source_field?: string;
          source_hash?: string;
          source_start?: number;
          statement?: string;
          updated_at?: string;
          user_edited?: boolean;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "candidate_claims_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "candidate_claims_evidence_id_fkey";
            columns: ["evidence_id"];
            isOneToOne: false;
            referencedRelation: "candidate_evidence";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "candidate_claims_resume_id_fkey";
            columns: ["resume_id"];
            isOneToOne: false;
            referencedRelation: "user_resumes";
            referencedColumns: ["id"];
          },
        ];
      };
      candidate_understanding: {
        Row: {
          content: string;
          created_at: string;
          error_code: string | null;
          evidence_id: string | null;
          id: string;
          model: string;
          resume_id: string | null;
          source_hash: string;
          status: string;
          updated_at: string;
          user_id: string;
          version: string;
        };
        Insert: {
          content?: string;
          created_at?: string;
          error_code?: string | null;
          evidence_id?: string | null;
          id?: string;
          model: string;
          resume_id?: string | null;
          source_hash: string;
          status: string;
          updated_at?: string;
          user_id: string;
          version: string;
        };
        Update: {
          content?: string;
          created_at?: string;
          error_code?: string | null;
          evidence_id?: string | null;
          id?: string;
          model?: string;
          resume_id?: string | null;
          source_hash?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
          version?: string;
        };
        Relationships: [
          {
            foreignKeyName: "candidate_understanding_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "candidate_understanding_evidence_id_fkey";
            columns: ["evidence_id"];
            isOneToOne: false;
            referencedRelation: "candidate_evidence";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "candidate_understanding_resume_id_fkey";
            columns: ["resume_id"];
            isOneToOne: false;
            referencedRelation: "user_resumes";
            referencedColumns: ["id"];
          },
        ];
      };
      understanding_build_usage: {
        Row: { build_count: number; usage_date: string; user_id: string };
        Insert: { build_count?: number; usage_date: string; user_id: string };
        Update: { build_count?: number; usage_date?: string; user_id?: string };
        Relationships: [
          {
            foreignKeyName: "understanding_build_usage_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      claim_extraction_usage: {
        Row: { extraction_count: number; usage_date: string; user_id: string };
        Insert: {
          extraction_count?: number;
          usage_date: string;
          user_id: string;
        };
        Update: {
          extraction_count?: number;
          usage_date?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "claim_extraction_usage_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      candidate_profiles: {
        Row: {
          availability: string;
          career_goals: string;
          created_at: string;
          current_responsibilities: string;
          current_role: string;
          excluded_claims: string[];
          github_url: string;
          linkedin_url: string;
          location: string;
          portfolio_url: string;
          relocation_preference: string;
          schema_version: number;
          startup_motivation: string;
          target_company_stages: string[];
          target_industries: string[];
          target_roles: string[];
          updated_at: string;
          user_id: string;
          work_authorization: string;
        };
        Insert: {
          availability?: string;
          career_goals?: string;
          created_at?: string;
          current_responsibilities?: string;
          current_role?: string;
          excluded_claims?: string[];
          github_url?: string;
          linkedin_url?: string;
          location?: string;
          portfolio_url?: string;
          relocation_preference?: string;
          schema_version?: number;
          startup_motivation?: string;
          target_company_stages?: string[];
          target_industries?: string[];
          target_roles?: string[];
          updated_at?: string;
          user_id: string;
          work_authorization?: string;
        };
        Update: {
          availability?: string;
          career_goals?: string;
          created_at?: string;
          current_responsibilities?: string;
          current_role?: string;
          excluded_claims?: string[];
          github_url?: string;
          linkedin_url?: string;
          location?: string;
          portfolio_url?: string;
          relocation_preference?: string;
          schema_version?: number;
          startup_motivation?: string;
          target_company_stages?: string[];
          target_industries?: string[];
          target_roles?: string[];
          updated_at?: string;
          user_id?: string;
          work_authorization?: string;
        };
        Relationships: [
          {
            foreignKeyName: "candidate_profiles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      extension_rate_limits: {
        Row: {
          created_at: string;
          request_count: number;
          updated_at: string;
          user_id: string;
          window_start: string;
        };
        Insert: {
          created_at?: string;
          request_count?: number;
          updated_at?: string;
          user_id: string;
          window_start?: string;
        };
        Update: {
          created_at?: string;
          request_count?: number;
          updated_at?: string;
          user_id?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      public_feedback_limits: {
        Row: {
          subject_hash: string;
          window_start: string;
          request_count: number;
        };
        Insert: {
          subject_hash: string;
          window_start: string;
          request_count: number;
        };
        Update: {
          subject_hash?: string;
          window_start?: string;
          request_count?: number;
        };
        Relationships: [];
      };
      generation_daily_reservations: {
        Row: {
          id: string;
          user_id: string;
          window_start: string;
          created_at: string;
          used_at: string | null;
          released_at: string | null;
          reviewed_operation_id: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          window_start: string;
          created_at?: string;
          used_at?: string | null;
          released_at?: string | null;
          reviewed_operation_id?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          window_start?: string;
          created_at?: string;
          used_at?: string | null;
          released_at?: string | null;
          reviewed_operation_id?: string | null;
        };
        Relationships: [];
      };
      generation_admission_state: {
        Row: {
          user_id: string;
          short_window_start: string;
          short_attempts: number;
          work_window_start: string;
          work_units: number;
          active_attempt_id: string | null;
          active_until: string | null;
          continuation_attempt_id: string | null;
          continuation_step: number | null;
        };
        Insert: {
          user_id: string;
          short_window_start?: string;
          short_attempts?: number;
          work_window_start?: string;
          work_units?: number;
          active_attempt_id?: string | null;
          active_until?: string | null;
          continuation_attempt_id?: string | null;
          continuation_step?: number | null;
        };
        Update: {
          user_id?: string;
          short_window_start?: string;
          short_attempts?: number;
          work_window_start?: string;
          work_units?: number;
          active_attempt_id?: string | null;
          active_until?: string | null;
          continuation_attempt_id?: string | null;
          continuation_step?: number | null;
        };
        Relationships: [];
      };
      generated_drafts: {
        Row: {
          content: string;
          conversation_id: string | null;
          cpl_score: number | null;
          created_at: string;
          draft_type: Database["public"]["Enums"]["draft_type"];
          feedback_at: string | null;
          id: string;
          is_accepted: boolean | null;
          metadata: Json | null;
          thread_id: string | null;
          thread_message_id: string | null;
          updated_at: string;
          user_edits: string | null;
          user_feedback: string | null;
          user_id: string;
          user_input_id: string;
        };
        Insert: {
          content: string;
          conversation_id?: string | null;
          cpl_score?: number | null;
          created_at?: string;
          draft_type: Database["public"]["Enums"]["draft_type"];
          feedback_at?: string | null;
          id?: string;
          is_accepted?: boolean | null;
          metadata?: Json | null;
          thread_id?: string | null;
          thread_message_id?: string | null;
          updated_at?: string;
          user_edits?: string | null;
          user_feedback?: string | null;
          user_id: string;
          user_input_id: string;
        };
        Update: {
          content?: string;
          conversation_id?: string | null;
          cpl_score?: number | null;
          created_at?: string;
          draft_type?: Database["public"]["Enums"]["draft_type"];
          feedback_at?: string | null;
          id?: string;
          is_accepted?: boolean | null;
          metadata?: Json | null;
          thread_id?: string | null;
          thread_message_id?: string | null;
          updated_at?: string;
          user_edits?: string | null;
          user_feedback?: string | null;
          user_id?: string;
          user_input_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "drafts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      credit_ledger: {
        Row: {
          balance_after: number;
          category: string | null;
          created_at: string;
          delta: number;
          generation_id: string | null;
          id: string;
          metadata: Json;
          reason: string;
          related_ledger_id: string | null;
          stripe_checkout_session_id: string | null;
          user_id: string;
        };
        Insert: {
          balance_after: number;
          category?: string | null;
          created_at?: string;
          delta: number;
          generation_id?: string | null;
          id?: string;
          metadata?: Json;
          reason: string;
          related_ledger_id?: string | null;
          stripe_checkout_session_id?: string | null;
          user_id: string;
        };
        Update: {
          balance_after?: number;
          category?: string | null;
          created_at?: string;
          delta?: number;
          generation_id?: string | null;
          id?: string;
          metadata?: Json;
          reason?: string;
          related_ledger_id?: string | null;
          stripe_checkout_session_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "credit_ledger_related_ledger_id_fkey";
            columns: ["related_ledger_id"];
            isOneToOne: false;
            referencedRelation: "credit_ledger";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "credit_ledger_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          cpl_score: number | null;
          created_at: string;
          email: string;
          full_name: string | null;
          id: string;
          preferences: Json | null;
          resume: string | null;
          resume_updated_at: string | null;
          target_job_description: string | null;
          updated_at: string;
          writing_style: Json | null;
        };
        Insert: {
          avatar_url?: string | null;
          cpl_score?: number | null;
          created_at?: string;
          email: string;
          full_name?: string | null;
          id: string;
          preferences?: Json | null;
          resume?: string | null;
          resume_updated_at?: string | null;
          target_job_description?: string | null;
          updated_at?: string;
          writing_style?: Json | null;
        };
        Update: {
          avatar_url?: string | null;
          cpl_score?: number | null;
          created_at?: string;
          email?: string;
          full_name?: string | null;
          id?: string;
          preferences?: Json | null;
          resume?: string | null;
          resume_updated_at?: string | null;
          target_job_description?: string | null;
          updated_at?: string;
          writing_style?: Json | null;
        };
        Relationships: [];
      };
      user_feedback: {
        Row: {
          comment: string | null;
          created_at: string;
          draft_id: string | null;
          feedback_type: string;
          id: string;
          metadata: Json | null;
          rating: number | null;
          user_id: string;
        };
        Insert: {
          comment?: string | null;
          created_at?: string;
          draft_id?: string | null;
          feedback_type: string;
          id?: string;
          metadata?: Json | null;
          rating?: number | null;
          user_id: string;
        };
        Update: {
          comment?: string | null;
          created_at?: string;
          draft_id?: string | null;
          feedback_type?: string;
          id?: string;
          metadata?: Json | null;
          rating?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "feedback_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_feedback_draft_id_fkey";
            columns: ["draft_id"];
            isOneToOne: false;
            referencedRelation: "generated_drafts";
            referencedColumns: ["id"];
          },
        ];
      };
      user_credit_accounts: {
        Row: {
          balance: number;
          created_at: string;
          lifetime_credits_purchased: number;
          lifetime_credits_used: number;
          trial_credits_granted_at: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          balance?: number;
          created_at?: string;
          lifetime_credits_purchased?: number;
          lifetime_credits_used?: number;
          trial_credits_granted_at?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          balance?: number;
          created_at?: string;
          lifetime_credits_purchased?: number;
          lifetime_credits_used?: number;
          trial_credits_granted_at?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_credit_accounts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      resume_uploads: {
        Row: {
          completed_at: string | null;
          content_sha256: string | null;
          created_at: string;
          declared_mime: string;
          declared_size: number;
          detected_mime: string | null;
          detected_size: number | null;
          expires_at: string;
          failure_code: string | null;
          file_name: string;
          id: string;
          page_count: number | null;
          parsed_character_count: number | null;
          quality_codes: string[];
          quarantine_cleaned_at: string | null;
          quarantine_cleanup_claimed_at: string | null;
          resume_id: string | null;
          retry_count: number;
          state: string;
          storage_path: string;
          updated_at: string;
          uploaded_at: string | null;
          user_id: string;
          validation_started_at: string | null;
        };
        Insert: {
          completed_at?: string | null;
          content_sha256?: string | null;
          created_at?: string;
          declared_mime: string;
          declared_size: number;
          detected_mime?: string | null;
          detected_size?: number | null;
          expires_at?: string;
          failure_code?: string | null;
          file_name: string;
          id?: string;
          page_count?: number | null;
          parsed_character_count?: number | null;
          quality_codes?: string[];
          quarantine_cleaned_at?: string | null;
          quarantine_cleanup_claimed_at?: string | null;
          resume_id?: string | null;
          retry_count?: number;
          state?: string;
          storage_path: string;
          updated_at?: string;
          uploaded_at?: string | null;
          user_id: string;
          validation_started_at?: string | null;
        };
        Update: {
          completed_at?: string | null;
          content_sha256?: string | null;
          created_at?: string;
          declared_mime?: string;
          declared_size?: number;
          detected_mime?: string | null;
          detected_size?: number | null;
          expires_at?: string;
          failure_code?: string | null;
          file_name?: string;
          id?: string;
          page_count?: number | null;
          parsed_character_count?: number | null;
          quality_codes?: string[];
          quarantine_cleaned_at?: string | null;
          quarantine_cleanup_claimed_at?: string | null;
          resume_id?: string | null;
          retry_count?: number;
          state?: string;
          storage_path?: string;
          updated_at?: string;
          uploaded_at?: string | null;
          user_id?: string;
          validation_started_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "resume_uploads_resume_id_fkey";
            columns: ["resume_id"];
            isOneToOne: false;
            referencedRelation: "user_resumes";
            referencedColumns: ["id"];
          },
        ];
      };
      user_resumes: {
        Row: {
          created_at: string;
          fact_review: Json;
          file_mime: string;
          file_name: string;
          file_size: number;
          id: string;
          is_primary: boolean;
          label: string;
          parsed_text: string;
          review_source_verified: boolean;
          storage_path: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          fact_review?: Json;
          file_mime: string;
          file_name: string;
          file_size: number;
          id?: string;
          is_primary?: boolean;
          label: string;
          parsed_text: string;
          review_source_verified?: boolean;
          storage_path?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          fact_review?: Json;
          file_mime?: string;
          file_name?: string;
          file_size?: number;
          id?: string;
          is_primary?: boolean;
          label?: string;
          parsed_text?: string;
          review_source_verified?: boolean;
          storage_path?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_preferences: {
        Row: {
          approved_message_count: number | null;
          auto_accept_threshold: number | null;
          avatar_url: string | null;
          content_categories: string[] | null;
          cpl_baseline: number | null;
          created_at: string | null;
          data_retention_days: number | null;
          display_name: string | null;
          enable_streaming: boolean | null;
          feedback_history: Json | null;
          formality_level: string | null;
          id: string;
          preferred_model: string | null;
          rejected_message_count: number | null;
          response_length: string | null;
          share_analytics: boolean | null;
          show_cpl_scores: boolean | null;
          style_patterns: Json | null;
          theme: string | null;
          timezone: string | null;
          updated_at: string | null;
          user_id: string;
          vocabulary_profile: Json | null;
          writing_style: Json | null;
        };
        Insert: {
          approved_message_count?: number | null;
          auto_accept_threshold?: number | null;
          avatar_url?: string | null;
          content_categories?: string[] | null;
          cpl_baseline?: number | null;
          created_at?: string | null;
          data_retention_days?: number | null;
          display_name?: string | null;
          enable_streaming?: boolean | null;
          feedback_history?: Json | null;
          formality_level?: string | null;
          id?: string;
          preferred_model?: string | null;
          rejected_message_count?: number | null;
          response_length?: string | null;
          share_analytics?: boolean | null;
          show_cpl_scores?: boolean | null;
          style_patterns?: Json | null;
          theme?: string | null;
          timezone?: string | null;
          updated_at?: string | null;
          user_id: string;
          vocabulary_profile?: Json | null;
          writing_style?: Json | null;
        };
        Update: {
          approved_message_count?: number | null;
          auto_accept_threshold?: number | null;
          avatar_url?: string | null;
          content_categories?: string[] | null;
          cpl_baseline?: number | null;
          created_at?: string | null;
          data_retention_days?: number | null;
          display_name?: string | null;
          enable_streaming?: boolean | null;
          feedback_history?: Json | null;
          formality_level?: string | null;
          id?: string;
          preferred_model?: string | null;
          rejected_message_count?: number | null;
          response_length?: string | null;
          share_analytics?: boolean | null;
          show_cpl_scores?: boolean | null;
          style_patterns?: Json | null;
          theme?: string | null;
          timezone?: string | null;
          updated_at?: string | null;
          user_id?: string;
          vocabulary_profile?: Json | null;
          writing_style?: Json | null;
        };
        Relationships: [];
      };
    };
    Views: {
      user_resume_review_sources: {
        Row: {
          fact_review: Json | null;
          id: string | null;
          is_primary: boolean | null;
          parsed_text: string | null;
          review_source_verified: boolean | null;
          updated_at: string | null;
          user_id: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      get_dashboard_metrics: { Args: { p_days?: number }; Returns: Json };
      cleanup_dashboard_activity: {
        Args: Record<string, never>;
        Returns: number;
      };
      prepare_next_refund_week: { Args: { p_anchor: string }; Returns: Json };
      set_primary_user_resume: {
        Args: { p_resume_id: string };
        Returns: Database["public"]["Tables"]["user_resumes"]["Row"][];
        SetofOptions: {
          from: "*";
          to: "user_resumes";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      clear_expired_refund_receipt_payloads: {
        Args: Record<string, never>;
        Returns: number;
      };
      claim_refund_receipt: { Args: Record<string, never>; Returns: Json };
      freeze_refund_receipt_payload: {
        Args: { p_id: string; p_lease: string; p_payload: Json };
        Returns: Json;
      };
      finish_refund_receipt: {
        Args: {
          p_id: string;
          p_lease: string;
          p_provider: string | null;
          p_code: string | null;
        };
        Returns: boolean;
      };
      expire_refund_receipt_leases: {
        Args: Record<string, never>;
        Returns: number;
      };
      prepare_refund_receipts: {
        Args: { p_start: string; p_end: string };
        Returns: Json;
      };
      list_refund_receipts: { Args: { p_offset: number }; Returns: Json };
      capture_generation_failure: {
        Args: { p_failure: Json };
        Returns: string;
      };
      list_refund_cases: { Args: { p_query: Json }; Returns: Json };
      get_refund_case: { Args: { p_id: string }; Returns: Json };
      review_refund_case: {
        Args: {
          p_id: string;
          p_actor: string;
          p_action: string;
          p_note: string;
          p_action_id: string;
        };
        Returns: Json;
      };
      execute_reviewed_refund: { Args: { p_id: string }; Returns: Json };
      aggregate_style_analytics: {
        Args: { end_date: string; start_date: string; target_user_id: string };
        Returns: undefined;
      };
      cancel_resume_upload: {
        Args: { p_upload_id: string };
        Returns: {
          changed: boolean;
          storage_path: string;
          upload_state: string;
        }[];
      };
      check_and_increment_rate_limit: {
        Args: { p_daily_limit?: number; p_user_id: string };
        Returns: {
          allowed: boolean;
          remaining: number;
          reset_time: string;
        }[];
      };
      reserve_public_feedback_slot: {
        Args: { p_subject_hash: string };
        Returns: { allowed: boolean; retry_time: string }[];
      };
      reserve_generation_daily_slot: {
        Args: { p_user_id: string; p_daily_limit: number };
        Returns: {
          allowed: boolean;
          remaining: number;
          reset_time: string;
          reservation_id: string | null;
        }[];
      };
      release_generation_daily_slot: {
        Args: { p_user_id: string; p_reservation_id: string };
        Returns: boolean;
      };
      start_generation_attempt: {
        Args: {
          p_user_id: string;
          p_reservation_id: string;
          p_work_units: number;
          p_short_limit: number;
          p_work_limit: number;
        };
        Returns: {
          allowed: boolean;
          denial_code: string | null;
          retry_time: string | null;
          attempt_id: string | null;
        }[];
      };
      reserve_reviewed_generation_daily_slot: {
        Args: {
          p_user_id: string;
          p_daily_limit: number;
          p_operation_id: string;
        };
        Returns: {
          allowed: boolean;
          remaining: number;
          reset_time: string;
          reservation_id: string | null;
          duplicate_request: boolean;
        }[];
      };
      admit_generation_continuation: {
        Args: {
          p_user_id: string;
          p_attempt_id: string;
          p_step: number;
          p_work_units: number;
          p_short_limit: number;
          p_work_limit: number;
        };
        Returns: {
          allowed: boolean;
          denial_code: string | null;
          retry_time: string | null;
          attempt_id: string | null;
        }[];
      };
      finish_generation_attempt: {
        Args: { p_user_id: string; p_attempt_id: string };
        Returns: boolean;
      };
      claim_resume_upload: {
        Args: { p_upload_id: string; p_user_id: string };
        Returns: {
          declared_mime: string;
          declared_size: number;
          file_name: string;
          retry_count: number;
          storage_path: string;
          upload_id: string;
          user_id: string;
        }[];
      };
      complete_resume_upload: {
        Args: {
          p_content_sha256: string;
          p_detected_mime: string;
          p_detected_size: number;
          p_label: string;
          p_page_count?: number | null;
          p_parsed_text: string;
          p_quality_codes?: string[];
          p_upload_id: string;
          p_user_id: string;
        };
        Returns: {
          already_completed: boolean;
          completed_resume_id: string;
        }[];
      };
      apply_credit_purchase: {
        Args: {
          p_credits: number;
          p_metadata?: Json;
          p_stripe_checkout_session_id: string;
          p_user_id: string;
        };
        Returns: {
          applied: boolean;
          balance: number;
        }[];
      };
      cleanup_old_security_violations: { Args: never; Returns: undefined };
      ensure_credit_account: {
        Args: { p_user_id: string };
        Returns: {
          balance: number;
          lifetime_credits_purchased: number;
          lifetime_credits_used: number;
          trial_credits_granted_at: string | null;
        }[];
      };
      expire_resume_uploads: {
        Args: { p_limit?: number };
        Returns: {
          storage_path: string;
          upload_id: string;
          user_id: string;
        }[];
      };
      mark_resume_uploads_cleaned: {
        Args: { p_upload_ids: string[] };
        Returns: number;
      };
      grant_trial_credits_once: {
        Args: { p_amount?: number; p_user_id: string };
        Returns: {
          balance: number;
          granted: boolean;
        }[];
      };
      find_similar_style_vectors:
        | {
            Args: {
              match_count: number;
              match_threshold: number;
              query_embedding: string;
            };
            Returns: {
              content: string;
              id: string;
              similarity: number;
            }[];
          }
        | {
            Args: {
              max_results?: number;
              query_category?: string;
              query_embedding: string;
              query_user_id: string;
              similarity_threshold?: number;
            };
            Returns: {
              category: string;
              content: string;
              cpl_score: number;
              created_at: string;
              id: string;
              similarity: number;
            }[];
          };
      match_category_style_vectors:
        | {
            Args: {
              category_name: string;
              match_count: number;
              match_threshold: number;
              query_embedding: string;
            };
            Returns: {
              id: string;
              similarity: number;
            }[];
          }
        | {
            Args: {
              category_filter: string;
              match_count?: number;
              match_threshold?: number;
              query_embedding: string;
            };
            Returns: {
              content: string;
              cpl_score: number;
              created_at: string;
              id: string;
              is_accepted: boolean;
              quality_score: number;
              similarity: number;
              user_id: string;
              user_input: string;
            }[];
          };
      match_similar_users_style_vectors:
        | {
            Args: {
              exclude_user_id: string;
              match_count?: number;
              match_threshold?: number;
              query_embedding: string;
            };
            Returns: {
              category: string;
              content: string;
              created_at: string;
              id: string;
              quality_score: number;
              similarity: number;
              user_id: string;
            }[];
          }
        | {
            Args: {
              match_count: number;
              match_threshold: number;
              query_embedding: string;
            };
            Returns: {
              similarity: number;
              user_id: string;
            }[];
          };
      match_user_style_vectors:
        | {
            Args: {
              match_count?: number;
              match_threshold?: number;
              query_embedding: string;
              user_id: string;
            };
            Returns: {
              category: string;
              content: string;
              cpl_score: number;
              created_at: string;
              id: string;
              is_accepted: boolean;
              quality_score: number;
              similarity: number;
              user_input: string;
            }[];
          }
        | {
            Args: {
              match_count: number;
              match_threshold: number;
              query_embedding: string;
              user_id_param: string;
            };
            Returns: {
              content_id: string;
              similarity: number;
            }[];
          };
      mark_resume_upload_uploaded: {
        Args: { p_upload_id: string; p_user_id: string };
        Returns: {
          changed: boolean;
          upload_state: string;
        }[];
      };
      reject_resume_upload: {
        Args: {
          p_failure_code: string;
          p_retryable?: boolean;
          p_upload_id: string;
          p_user_id: string;
        };
        Returns: {
          changed: boolean;
          upload_state: string;
        }[];
      };
      refund_generation_credits: {
        Args: {
          p_amount: number;
          p_metadata?: Json;
          p_reservation_id: string;
          p_user_id: string;
        };
        Returns: {
          balance: number;
          refunded: boolean;
        }[];
      };
      reserve_generation_credits: {
        Args: { p_category: string; p_cost: number; p_user_id: string };
        Returns: {
          allowed: boolean;
          balance_after: number;
          reservation_id: string | null;
        }[];
      };
      reserve_claim_extraction: {
        Args: { p_limit: number };
        Returns: boolean;
      };
      reserve_understanding_build: {
        Args: { p_limit: number };
        Returns: boolean;
      };
      reserve_resume_upload: {
        Args: {
          p_declared_mime: string;
          p_declared_size: number;
          p_file_name: string;
        };
        Returns: {
          bucket_id: string;
          expires_at: string;
          storage_path: string;
          upload_id: string;
        }[];
      };
      schedule_security_cleanup: { Args: never; Returns: undefined };
      update_vector_retrieval_stats: {
        Args: { vector_ids: string[] };
        Returns: undefined;
      };
    };
    Enums: {
      draft_type: "grammar_fix" | "adaptive_polish";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      draft_type: ["grammar_fix", "adaptive_polish"],
    },
  },
} as const;
