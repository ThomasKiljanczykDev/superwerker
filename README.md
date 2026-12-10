# superwerker - automated best practices for AWS

## About this fork

This is a personal fork of [superwerker/superwerker](https://github.com/superwerker/superwerker). It is provided as-is, without warranty and without any responsibility for what it does to your AWS accounts. It changes a Control Tower landing zone and an AWS Organization, so review the changes before you deploy. Issues are welcome, support is best-effort.

What is trimmed or changed compared to upstream:

- The LivingDocumentation dashboard is removed.
- GuardDuty, Security Hub and Backup are removed, including the `IncludeGuardDuty`, `IncludeSecurityHub` and `IncludeBackup` parameters. A stack update from an older template must not pass these parameters.
- The service control policy only contains `PreventLeavingOrganization`. The Security Hub and Backup protection statements are gone.
- The Prepare stack no longer creates a KMS key for Control Tower. A fresh install creates one on demand when `/superwerker/controltower/kms_key` is not set yet.
- Public sharing of SSM documents is blocked in every account and governed region, including accounts created later (Security Hub SSM.7). Removing superwerker leaves the setting in place.
- Public sharing of EBS snapshots is blocked on every top-level OU registered with Control Tower (CT.EC2.PV.7), including OUs registered later. See [docs/adrs/ebs-snapshot-block-public-access.md](docs/adrs/ebs-snapshot-block-public-access.md).
- Centralized root access is enabled for member accounts, and their root user credentials are deleted (Security Hub IAM.6 and IAM.9). `RemoveMemberRootCredentials` (default `Yes`) opts out of the deletion. Removing superwerker leaves both in place. See [docs/adrs/root-access.md](docs/adrs/root-access.md).
- Toolchain: a pnpm workspace instead of yarn (see [DEVELOPMENT.md](DEVELOPMENT.md)), Node.js 26 and Python 3.14 Lambda runtimes (CDK provider framework functions keep aws-cdk-lib's default Node.js runtime), vitest.
- The S3 bucket for Lambda code and nested templates is configurable at synth time (`SUPERWERKER_ASSET_BUCKET` or `-c assetBucketName=...`, default is upstream's `superwerker-resources-${AWS::Region}`, which this fork does not publish to).
- Releases are made by the fork's own workflow, not upstream's.

Versions follow `v1.3.0-tk.N`: upstream version 1.3.0 plus the fork's counter.

### Deploy from a GitHub Release into your own bucket

Details and the required AWS setup are in [docs/fork-release.md](docs/fork-release.md).

1. Create a private S3 bucket in the region you will deploy superwerker into, readable by the account that runs CloudFormation.
2. Download the release assets, extract them and upload them with the helper script. It replaces the placeholder bucket name in the templates and uploads the assets, then prints the template URL:

   ```sh
   gh release download v1.3.0-tk.1 -R ThomasKiljanczykDev/superwerker -D release
   tar -xzf release/superwerker-assets.tar.gz -C release
   scripts/upload-release-assets.sh release <your-bucket>
   ```

3. Create or update the CloudFormation stack from that template URL, see [Installation](#installation). When updating an existing stack, review the change set first and pass all parameters explicitly.

### How upstream is merged

`upstream-main` is a pure mirror of `superwerker/superwerker` `main` (fast-forward only). It is merged into the fork's `main` with a merge commit. The fork never rebases `main`, because releases are pinned to tags.

[![kreuzwerker.de](https://badgen.net/badge/by/kreuzwerker/C62B3F?1)](https://kreuzwerker.de/post/introducing-superwerker)
[![superluminar.io](https://badgen.net/badge/by/superluminar/ff3b61?1)](https://superluminar.io/2021/02/15/superwerker-kostenloser-schnellstart-in-die-aws-cloud/)
[![MIT License](https://badgen.now.sh/badge/License/MIT/blue?1)](https://github.com/superwerker/superwerker/blob/master/LICENSE.md)

> The superwerker open source solution by **AWS Advanced Partners** [kreuzwerker](https://kreuzwerker.de/) and [superluminar](https://superluminar.io/) automates the setup of an AWS Cloud environment with prescriptive best practices. It enables startups and SMBs to focus on their core business - by saving setup and maintenance time and money.

![superwerker](/docs/images/splash.jpg)

## Installation guide

[![Installation in a nutshell](https://i.vimeocdn.com/filter/overlay?src0=https%3A%2F%2Fi.vimeocdn.com%2Fvideo%2F1062388452_295x166.webp&src1=http%3A%2F%2Ff.vimeocdn.com%2Fp%2Fimages%2Fcrawler_play.png)](https://player.vimeo.com/video/513105990)


Install from this fork's GitHub Releases, see [About this fork](#about-this-fork) and [docs/fork-release.md](docs/fork-release.md). Upstream's install channels (AWS Quick Start, its release bucket) are not used by this fork.

### Installation prerequisites

- A dedicated AWS Account with administrative access ([sign up here](https://portal.aws.amazon.com/billing/signup))
- A domain and manageable DNS settings (You can register domains with [Amazon Route53](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/domain-register.html))

### Installation

Get the template URL as described in [Deploy from a GitHub Release into your own bucket](#deploy-from-a-github-release-into-your-own-bucket), then create a CloudFormation stack from it in the bucket's region. Parameters:

- `Domain` and `Subdomain`: used for RootMail, see [Technical FAQ](#technical-faq).
- `NotificationsMail`: optional, enables the Notifications component.
- `IncludeBudget`, `IncludeServiceControlPolicies`: `Yes` or `No`.
- `RemoveMemberRootCredentials`: `Yes` (default) deletes the root user credentials of all member accounts, `No` keeps them. See [docs/adrs/root-access.md](docs/adrs/root-access.md).

Upstream's [superwerker guide](https://superwerker.awsworkshop.io/installation.html) walks through the same stack creation and the steps after it, such as the DNS delegation for the subdomain. Its template links point to upstream releases; use this fork's template URL instead.
    
## What's included in the setup?

Superwerker configures the following AWS services and features in a fully automated way:

1. [AWS Control Tower](https://aws.amazon.com/controltower/) and [AWS Single Sign-On](https://aws.amazon.com/single-sign-on/) as the basis for a future-proof multi-account setup
2. [AWS Budget](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html) that is auto-adjusting for cost control
3. [Service control policies](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_scps.html) to protect the infrastructure from intentional or unintentional mistakes
4. [AWS Systems Manager](https://aws.amazon.com/systems-manager) OpsCenter/Items notification aggregation and incident response handling
5. Secure mailboxes and service catalogue aliases for all root accounts
6. [Block public sharing of SSM documents](https://docs.aws.amazon.com/securityhub/latest/userguide/ssm-controls.html#ssm-7) (Security Hub SSM.7) in all accounts and governed regions
7. [Centralized root access](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_root-enable-root-access.html) for member accounts, with their root user credentials deleted (Security Hub IAM.6 and IAM.9)
8. [Block public sharing of EBS snapshots](https://docs.aws.amazon.com/controltower/latest/controlreference/ct-ec2-pv-7.html) (Control Tower CT.EC2.PV.7) on every top-level OU registered with Control Tower, including OUs registered later. See [docs/adrs/ebs-snapshot-block-public-access.md](docs/adrs/ebs-snapshot-block-public-access.md)

### Say what again? (the non-technical what's included)

AWS provides all the building blocks. superwerker adds the wiring and `how to` so you can start right ahead with a well-architected AWS foundation:

1. Manage multiple AWS accounts and perform access management
2. Sign in to your AWS accounts with your existing login provider (usually your email infrastructure provider, e.g. Office 365 or Google Workspace)
3. Security built-in:
    1. Protect superuser (`root`) access to your AWS accounts: member accounts have no root user credentials, privileged tasks run from the management account
4. Cost control built-in: automatic budget alarms
5. Low total cost of ownership: native and maintenance-free AWS service are used (no third-party tooling required)
6. Notification centre: aggregates notifications from several services in a single place
7. Gradual roll-out: features can be enabled/disabled individually

## Help & Feedback

- Problems with this fork: open an [issue in this repository](https://github.com/ThomasKiljanczykDev/superwerker/issues). Support is best-effort.
- Upstream superwerker has its own [issues](https://github.com/superwerker/superwerker/issues) and the [#superwerker](https://og-aws.slack.com/archives/C01CQ34TC93) channel in the OG-AWS Slack; they do not cover this fork.

## FAQ

### Should I use superwerker?

superwerker is ideal for quickly getting started with the AWS Cloud with preconceived decisions based on years of experience. Start-ups and small to medium-sized companies, where time-to-market and financial aspects play an especially important role, can benefit in particular.

As a rule of thumb: if you have no dedicated AWS team or cloud centre of excellence in-house, you should use superwerker.

But also large companies can use superwerker as a basis. Since superwerker is open source, it can also be tailored to individual needs.

### What does superwerker cost?

superwerker itself is free and open source under an MIT licence. Costs may be incurred by the AWS services you set up. Smaller set-ups and test set-ups cost less than $10/month.

You can find more information about the costs on the detailed pricing pages for the services used, e.g. Control Tower, AWS Budgets

### How do I install superwerker?

superwerker uses the proven infrastructure-as-code service AWS CloudFormation for installation. Please have a look at the [installation section](#installation).

### Can I activate and deactivate the features of superwerker individually?

Control Tower, RootMail, the account preparation and centralized root access are always installed. These features can be switched individually, which enables a gradual roll-out and facilitates installation into an existing AWS set-up:

- Budget: `IncludeBudget` (`Yes`/`No`)
- Service control policies: `IncludeServiceControlPolicies` (`Yes`/`No`)
- Notifications: enabled when `NotificationsMail` is set, disabled when it is empty
- Deletion of member account root user credentials: `RemoveMemberRootCredentials` (`Yes`/`No`)

### How do I receive updates?

Releases are published as GitHub Releases of this fork. Upload the new release assets to your bucket as described in [About this fork](#about-this-fork), then update the CloudFormation stack with `Replace current template` and the new template URL. Review the change set and pass all parameters explicitly. See [docs/fork-release.md](docs/fork-release.md).

### Can I use superwerker for existing AWS set-ups?

superwerker is primarily designed for new AWS set-ups and can be used if AWS Control Tower is available in the respective region. superwerker will then try to set up services including Control Tower. Depending on whether you already have them, you may need to clear the set-up accordingly beforehand.

### Which regions is superwerker available in?

Since superwerker uses AWS Control Tower as a basis, it is available in all regions where Control Tower is supported. Regions that are [not enabled by default](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-regions.html#manage-acct-regions-considerations) are currently not supported. 

### What is the difference compared to Control Tower/Landing Zone?

AWS Control Tower and Landing Zone also use AWS fundamentally, but leave a lot of free scope. Building on AWS Control Tower, superwerker provides further guide rails and facilitates a quick-start with AWS even further.

### How can I expand superwerker?

superwerker deliberately offers few parameters for adjustment. It has been designed to coexist with solutions like AWS Control Tower (+ Customizations) or with CloudFormation StackSets. These can be used to further customise the AWS set-up.

### If I no longer want to use superwerker, will my AWS set-up stop working?

superwerker uses AWS CloudFormation for installation and updates. If the CloudFormation stack is deleted, the superwerker templates will also be deleted. This can negatively affect the running AWS set-up.

### How does superwerker differ from the Well-Architected Framework?

It’s complementary. You can consider superwerker a “well set-up”. At the same time, the underlying design decisions take into account the pillars of WAF. superwerker pushes the workloads into the Well-Architected direction using certain guardrails.

### Do you have access to our AWS account?

No, superwerker runs exclusively in your AWS account and does not communicate with the internet.

### What happens if AWS offers features of superwerker itself?

superwerker always aims to build on AWS services and features. If a superwerker feature becomes obsolete because AWS releases it as a service or feature itself, we will adapt superwerker.

### Can using superwerker break existing workloads?

Some of the infrastructure that superwerker sets up carries out changes to existing set-ups, for example Control Tower and Service Control Policies, which restrict services and regions. For this reason, we cannot rule out the possibility of impacting existing workloads. We will be happy to help you when evaluating this issue.

## Technical FAQ

### Why do I need a domain and subdomain

They are only used for the RootMail feature. These values have no relevance for the domains of your final applications and workloads.
In most cases the domain will be `example.com` and the subdomain `aws`.
You must have the possibility to add an `NS` entry for `aws.example.com` in your domain registrar console, otherwise the superwerker installation will not succeed.

### What kind of Notifications are sent to the NotificationMail?

At the moment, those are notifications about new OpsItems. Those OpsItems are created from the RootMail feature. So these notifications are about new created AWS accounts or requested password resets. Member accounts have no root password, so a password reset mail without a preceding "allow password recovery" task is a signal to investigate.

## Design decisions

### Forward compability and adoption

As soon as AWS releases a feature/service which makes parts of superwerker obsolete, we will adopt.
In an ideal world this project would not have to exist.

### Low total cost of ownership

- use native AWS services when possible
- use functionless / managed runtimes when possible
- whenever the cost of a service or option (e.g. logging to S3 as opposed to logging to CloudWatch Logs) is negligible it will be added without opt-out

Preferred services: CloudFormation, Systems Manager, Parameter Store, Lambda, CodePipeline / Build

### Tested code

All features need to have tests. We prefer integration tests which tests the correct end state. This usually results in the use of real AWS APIs for tests and no mocks.

### Idempotent and convergent

All code has to be idempotent so we ensure that tasks can be re-run without breaking and without changing the result.
All code has to be convergent so we ensure that tasks which have been interrupted formerly can re-run and converge to the final state.

### Event-driven

We use CloudWatch Events where possible in order to decouple architecture. We acknowledge this decision makes end-to-end testing harder sometimes.

## Thanks

- [Ian McKay and his AWS Account Controller](https://github.com/iann0036/aws-account-controller)
- [awsapilib](https://github.com/schubergphilis/awsapilib/)
- [Flo Motlik / theserverlessway.com AWS Baseline](https://github.com/theserverlessway/aws-baseline)
