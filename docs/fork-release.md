# Fork release

`.github/workflows/fork-release.yml` builds, tests and synthesizes superwerker, uploads the template and assets to one S3 bucket through GitHub OIDC, and creates a GitHub Release. Upstream's `release.yml` is guarded to run only in `superwerker/superwerker`.

Trigger it with a tag matching `v*-tk.*` or manually with a version input, e.g. `1.3.0-tk.1`.

## Repository variables

Settings > Secrets and variables > Actions > Variables. No secrets are needed.

| Variable | Example | Meaning |
|---|---|---|
| `ASSET_BUCKET_NAME` | `my-superwerker-assets` | Bucket for assets and templates. Read at synth time (`SUPERWERKER_ASSET_BUCKET`), so it is baked into the uploaded template. May contain `${AWS::Region}` when one bucket per region exists |
| `ASSET_BUCKET_REGION` | `us-east-1` | Region of the bucket. Assets are published only there (`SUPERWERKER_ASSET_REGIONS`) |
| `AWS_RELEASE_ROLE_ARN` | `arn:aws:iam::<account-id>:role/<role-name>` | Role the workflow assumes |

A literal bucket name pins the stack to the bucket's region: Lambda code must be in the same region as the function. Deploy superwerker into `ASSET_BUCKET_REGION`, or use a `${AWS::Region}` name with a bucket and an asset upload per region.

Without the variables, local synth keeps upstream's default bucket `superwerker-resources-${AWS::Region}`. Override with `SUPERWERKER_ASSET_BUCKET=<name> pnpm synth` or `pnpm exec cdk synth -c assetBucketName=<name>`.

## AWS prerequisites

1. S3 bucket in `ASSET_BUCKET_REGION`, private, block public access on. Bucket policy allowing the consuming principals to read `s3:GetObject` (e.g. `aws:PrincipalOrgID` of the organization). CloudFormation reads nested templates and Lambda code with the caller's credentials.
2. IAM OIDC identity provider `token.actions.githubusercontent.com`, audience `sts.amazonaws.com`.
3. IAM role trusted by that provider, scoped to this repository:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Federated": "arn:aws:iam::<account-id>:oidc-provider/token.actions.githubusercontent.com" },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
        "StringLike": { "token.actions.githubusercontent.com:sub": "repo:<owner>/<repo>:*" }
      }
    }
  ]
}
```

   Tighten `sub` to `repo:<owner>/<repo>:ref:refs/tags/v*` and `repo:<owner>/<repo>:ref:refs/heads/main` if manual runs only happen on `main`.

4. Role permissions, minimal:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"], "Resource": "arn:aws:s3:::<bucket>/*" },
    { "Effect": "Allow", "Action": ["s3:ListBucket", "s3:GetBucketLocation"], "Resource": "arn:aws:s3:::<bucket>" }
  ]
}
```

`cdk-assets` checks for existing objects before uploading (`GetObject`/`ListBucket`), so those are needed besides `PutObject`.

## Release contents

- `superwerker.template.yaml`: root template referencing the bucket name `REPLACE_ASSET_BUCKET`.
- `superwerker-assets.tar.gz`: tree `<version>/...` with the nested templates (`*.json`) and Lambda code zips. The individual `*.zip` files are attached as well.

## Deploying from a release into your own bucket

```sh
gh release download v1.3.0-tk.1 -R <owner>/<repo> -D release
tar -xzf release/superwerker-assets.tar.gz -C release
scripts/upload-release-assets.sh release <your-bucket>
```

The script replaces the placeholder with your bucket name in the template and the nested templates, uploads everything under `<version>/` and prints the template URL for CloudFormation. The bucket must be in the region you deploy into.
