<?php
// Creates a user, a campaign and an API token in a throwaway Kanka, prints the token.
chdir('/app/www'); require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
use App\Models\User;
$u = User::first();
if (!$u) { $u = new User; $u->forceFill(['name'=>'tester','email'=>'tester@example.com','password'=>bcrypt('localtest')])->save(); }
auth()->login($u);
App\Models\Campaign::first() ?: app(App\Services\Campaign\CreateService::class)->user($u)->data(['name'=>'Import test'])->create();
echo $u->createToken('azgaar-to-kanka-test')->accessToken;
